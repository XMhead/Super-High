use std::{
    fmt::Write as _,
    net::{SocketAddr, TcpStream},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::{anyhow, ensure, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
use qrcode::{Color, QrCode};
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use superhigh_mobile_host::{decoded_path, parse_body, write_json, write_json_error, HttpRequest};
use uuid::Uuid;

use crate::db::AppDb;

const PAIR_ROUTE: &str = "/api/mobile/pair";
const PROOF_ROUTE: &str = "/api/mobile/pair/proof";
const OFFER_TTL: Duration = Duration::from_secs(180);

pub(crate) struct MobilePairing {
    db: Arc<AppDb>,
    key: EcdsaKeyPair,
    host_id: String,
    offer: Mutex<Option<(String, Instant)>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PairingOffer {
    link: String,
    qr_size: usize,
    qr_path: String,
    valid_seconds: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PairedDevice {
    device_id: String,
    label: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest {
    host_id: String,
    code: String,
    label: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProofRequest {
    nonce: String,
    device_id: Option<String>,
}

impl MobilePairing {
    pub(crate) fn new(db: Arc<AppDb>) -> Result<Self> {
        let random = SystemRandom::new();
        let document = db.with_connection(|conn| {
            if let Some(key) = conn
                .query_row(
                    "SELECT private_key FROM mobile_pairing_identity WHERE id=1",
                    [],
                    |row| row.get::<_, Vec<u8>>(0),
                )
                .optional()?
            {
                return Ok(key);
            }
            let key = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &random)
                .map_err(|_| anyhow!("无法生成手机配对密钥"))?;
            conn.execute(
                "INSERT OR IGNORE INTO mobile_pairing_identity(id,private_key) VALUES(1,?1)",
                [key.as_ref()],
            )?;
            Ok(conn.query_row(
                "SELECT private_key FROM mobile_pairing_identity WHERE id=1",
                [],
                |row| row.get(0),
            )?)
        })?;
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &document, &random)
            .map_err(|_| anyhow!("无法读取手机配对密钥"))?;
        let hash = format!("{:x}", Sha256::digest(key.public_key().as_ref()));
        Ok(Self {
            db,
            key,
            host_id: hash[..32].to_owned(),
            offer: Mutex::new(None),
        })
    }

    pub(crate) fn offer(&self, address: &str) -> Result<PairingOffer> {
        let code = Uuid::new_v4().simple().to_string();
        let mut link = reqwest::Url::parse("superhigh://pair")?;
        link.query_pairs_mut()
            .append_pair("host", address)
            .append_pair("key", &URL_SAFE_NO_PAD.encode(self.key.public_key()))
            .append_pair("code", &code);
        let link: String = link.into();
        let matrix = QrCode::new(link.as_bytes())?;
        let width = matrix.width();
        let mut qr_path = String::new();
        for (index, color) in matrix.into_colors().into_iter().enumerate() {
            if color == Color::Dark {
                write!(
                    qr_path,
                    "M{} {}h1v1h-1z",
                    index % width + 4,
                    index / width + 4
                )?;
            }
        }
        *self.offer.lock().unwrap() = Some((code, Instant::now() + OFFER_TTL));
        Ok(PairingOffer {
            link,
            qr_size: width + 8,
            qr_path,
            valid_seconds: OFFER_TTL.as_secs(),
        })
    }

    pub(crate) fn devices(db: &AppDb) -> Result<Vec<PairedDevice>> {
        db.with_connection(|conn| {
            let mut stmt = conn
                .prepare("SELECT device_id,label FROM mobile_paired_devices ORDER BY rowid DESC")?;
            let list = stmt.query_map([], |row| {
                Ok(PairedDevice {
                    device_id: row.get(0)?,
                    label: row.get(1)?,
                })
            })?;
            Ok(list.collect::<rusqlite::Result<_>>()?)
        })
    }

    pub(crate) fn revoke(db: &AppDb, device_id: &str) -> Result<()> {
        db.with_connection(|conn| {
            conn.execute(
                "DELETE FROM mobile_paired_devices WHERE device_id=?1",
                [device_id],
            )?;
            Ok(())
        })
    }

    pub(crate) fn accepts(&self, token: &str) -> bool {
        token.len() == 68
            && token.starts_with("shp_")
            && self
                .db
                .with_connection(|conn| {
                    let digest = Sha256::digest(token.as_bytes());
                    Ok(conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM mobile_paired_devices WHERE token_hash=?1)",
                        [&digest[..]],
                        |row| row.get(0),
                    )?)
                })
                .unwrap_or(false)
    }

    fn redeem(&self, request: PairRequest) -> Result<serde_json::Value> {
        let mut offer = self.offer.lock().unwrap();
        ensure!(
            request.host_id == self.host_id
                && offer.as_ref().is_some_and(
                    |(code, deadline)| request.code == *code && Instant::now() < *deadline
                ),
            "配对码已失效，请在电脑生成新的二维码"
        );
        let device_id = Uuid::new_v4().simple().to_string();
        let token = format!("shp_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let label: String = request
            .label
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .take(60)
            .collect();
        let label = if label.is_empty() { "Android" } else { &label };
        let digest = Sha256::digest(token.as_bytes());
        self.db.with_connection(|conn| {
            conn.execute(
                "INSERT INTO mobile_paired_devices(device_id,label,token_hash) VALUES(?1,?2,?3)",
                params![device_id, label, &digest[..]],
            )?;
            Ok(())
        })?;
        *offer = None;
        Ok(json!({"deviceId":device_id, "token":token}))
    }

    fn proof(&self, request: ProofRequest, endpoint: SocketAddr) -> Result<serde_json::Value> {
        let device_id = request.device_id.as_deref().unwrap_or_default();
        ensure!(
            is_hex_id(&request.nonce) && (device_id.is_empty() || is_hex_id(device_id)),
            "连接校验参数无效"
        );
        let authorized = device_id.is_empty()
            || self.db.with_connection(|conn| {
                Ok(conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM mobile_paired_devices WHERE device_id=?1)",
                    [device_id],
                    |row| row.get(0),
                )?)
            })?;
        let data = format!(
            "superhigh-pair-proof-v1:{endpoint}:{}:{}:{}",
            request.nonce,
            device_id,
            u8::from(authorized)
        );
        let signature = self
            .key
            .sign(&SystemRandom::new(), data.as_bytes())
            .map_err(|_| anyhow!("电脑身份校验失败"))?;
        Ok(json!({"authorized":authorized, "signature": URL_SAFE_NO_PAD.encode(signature)}))
    }

    pub(crate) fn handles(request: &HttpRequest) -> bool {
        request.method == "POST"
            && matches!(
                decoded_path(&request.raw_path).as_str(),
                PAIR_ROUTE | PROOF_ROUTE
            )
    }

    pub(crate) fn route(&self, stream: &mut TcpStream, request: &HttpRequest) {
        let value = if decoded_path(&request.raw_path) == PAIR_ROUTE {
            let Some(body) = parse_body(stream, &request.body) else {
                return;
            };
            self.redeem(body)
        } else {
            let Some(body) = parse_body(stream, &request.body) else {
                return;
            };
            stream
                .local_addr()
                .map_err(anyhow::Error::from)
                .and_then(|endpoint| self.proof(body, endpoint))
        };
        match value {
            Ok(body) => write_json(stream, 200, &body),
            Err(error) => write_json_error(stream, 400, &error.to_string()),
        }
    }

    pub(crate) fn advertise(&self, port: u16) -> mdns_sd::Result<Discovery> {
        let daemon = Discovery(ServiceDaemon::new()?);
        daemon.0.disable_interface(IfKind::IPv6)?;
        daemon.0.set_ip_check_interval(3)?;
        let hostname = format!("superhigh-{}.local.", self.host_id);
        let instance = format!("SuperHigh-{}-{port}", self.host_id);
        daemon.0.register(
            ServiceInfo::new(
                "_superhigh._tcp.local.",
                &instance,
                &hostname,
                "",
                port,
                None,
            )?
            .enable_addr_auto(),
        )?;
        Ok(daemon)
    }
}

pub(crate) struct Discovery(ServiceDaemon);

impl Drop for Discovery {
    fn drop(&mut self) {
        if let Ok(done) = self.0.shutdown() {
            let _ = done.recv_timeout(Duration::from_secs(1));
        }
    }
}

fn is_hex_id(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|value| value.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{UnparsedPublicKey, ECDSA_P256_SHA256_FIXED};

    #[test]
    fn pairing_code_is_single_use_and_revocation_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(AppDb::new(dir.path()).unwrap());
        let first = MobilePairing::new(Arc::clone(&db)).unwrap();
        let offer = first.offer("http://192.0.2.8:10320").unwrap();
        let link = reqwest::Url::parse(&offer.link).unwrap();
        let code = link
            .query_pairs()
            .find(|(key, _)| key == "code")
            .unwrap()
            .1
            .into_owned();
        let request = || PairRequest {
            host_id: first.host_id.clone(),
            code: code.clone(),
            label: "Android".into(),
        };
        let reply = first.redeem(request()).unwrap();
        assert!(first.redeem(request()).is_err());
        let id = reply["deviceId"].as_str().unwrap();
        let token = reply["token"].as_str().unwrap();
        let reopened = MobilePairing::new(Arc::clone(&db)).unwrap();
        assert_eq!(reopened.host_id, first.host_id);
        assert!(reopened.accepts(token));
        MobilePairing::revoke(&db, id).unwrap();
        assert!(!reopened.accepts(token));
        let nonce = "11112222333344445555666677778888";
        let endpoint = "192.0.2.9:10320".parse().unwrap();
        let proof = reopened
            .proof(
                ProofRequest {
                    nonce: nonce.into(),
                    device_id: Some(id.into()),
                },
                endpoint,
            )
            .unwrap();
        assert_eq!(proof["authorized"], false);
        let signature = URL_SAFE_NO_PAD
            .decode(proof["signature"].as_str().unwrap())
            .unwrap();
        let verifier = UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, first.key.public_key());
        let message = format!("superhigh-pair-proof-v1:{endpoint}:{nonce}:{id}:0");
        verifier.verify(message.as_bytes(), &signature).unwrap();
        let relayed = format!("superhigh-pair-proof-v1:192.0.2.8:10320:{nonce}:{id}:0");
        assert!(verifier.verify(relayed.as_bytes(), &signature).is_err());
    }
}
