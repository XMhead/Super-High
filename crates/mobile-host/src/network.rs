use anyhow::Context;
use std::{
    net::{Ipv4Addr, TcpListener},
    sync::atomic::{AtomicBool, Ordering},
    thread,
};

pub const BIND_ADDRESS: &str = "0.0.0.0";

pub(crate) fn stop_listener_thread(
    stop: &AtomicBool,
    listener_thread: Option<thread::JoinHandle<()>>,
) {
    stop.store(true, Ordering::Relaxed);
    if let Some(listener_thread) = listener_thread {
        let _ = listener_thread.join();
    }
}

pub fn bind_mobile_host_listener(port: u16) -> anyhow::Result<TcpListener> {
    let listener = match TcpListener::bind((BIND_ADDRESS, port)) {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            TcpListener::bind((BIND_ADDRESS, 0)).with_context(|| {
                format!("failed to bind mobile host after port {port} was occupied")
            })?
        }
        Err(error) => {
            return Err(error).with_context(|| format!("failed to bind mobile host on port {port}"))
        }
    };
    Ok(listener)
}

pub fn urls_for_port(port: u16) -> Vec<String> {
    let mut ips = lan_ipv4_addresses();
    ips.dedup();
    ips.push(Ipv4Addr::LOCALHOST);
    ips.into_iter()
        .map(|ip| format!("http://{ip}:{port}"))
        .collect()
}

fn usable_lan_ipv4(ip: Ipv4Addr) -> bool {
    // Only advertise private LAN addresses, never loopback, APIPA or TUN benchmark ranges.
    ip.is_private()
}

#[cfg(windows)]
fn lan_ipv4_addresses() -> Vec<Ipv4Addr> {
    use windows_sys::Win32::{
        Foundation::ERROR_BUFFER_OVERFLOW,
        NetworkManagement::{
            IpHelper::{
                GetAdaptersAddresses, GetIfEntry2, GAA_FLAG_INCLUDE_GATEWAYS,
                IP_ADAPTER_ADDRESSES_LH, MIB_IF_ROW2,
            },
            Ndis::IfOperStatusUp,
        },
        Networking::WinSock::{IpDadStatePreferred, AF_INET, SOCKADDR_IN},
    };

    let mut size = 16 * 1024u32;
    for _ in 0..3 {
        // The Windows linked structures require aligned storage which must stay alive
        // while walking adapter and unicast pointers returned inside this allocation.
        let mut storage = vec![0u64; (size as usize + 7) / 8];
        let first = storage.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        let result = unsafe {
            GetAdaptersAddresses(
                AF_INET as u32,
                GAA_FLAG_INCLUDE_GATEWAYS,
                std::ptr::null(),
                first,
                &mut size,
            )
        };
        if result == ERROR_BUFFER_OVERFLOW {
            continue;
        }
        if result != 0 {
            return Vec::new();
        }
        let mut addresses = Vec::new();
        let mut current = first;
        unsafe {
            while let Some(adapter) = current.as_ref() {
                current = adapter.Next;
                if adapter.OperStatus != IfOperStatusUp || !matches!(adapter.IfType, 6 | 71) {
                    continue;
                }
                let mut row: MIB_IF_ROW2 = std::mem::zeroed();
                row.InterfaceLuid = adapter.Luid;
                // HardwareInterface is bit 0. Reject virtual Ethernet/TUN adapters.
                if GetIfEntry2(&mut row) != 0 || row.InterfaceAndOperStatusFlags._bitfield & 1 == 0
                {
                    continue;
                }
                let mut unicast = adapter.FirstUnicastAddress;
                while let Some(address) = unicast.as_ref() {
                    unicast = address.Next;
                    if address.DadState != IpDadStatePreferred
                        || address.Address.iSockaddrLength
                            < std::mem::size_of::<SOCKADDR_IN>() as i32
                    {
                        continue;
                    }
                    let Some(socket) = address.Address.lpSockaddr.cast::<SOCKADDR_IN>().as_ref()
                    else {
                        continue;
                    };
                    if socket.sin_family != AF_INET {
                        continue;
                    }
                    let ip = Ipv4Addr::from(socket.sin_addr.S_un.S_addr.to_ne_bytes());
                    if usable_lan_ipv4(ip) {
                        addresses.push((
                            adapter.FirstGatewayAddress.is_null(),
                            adapter.Ipv4Metric,
                            ip,
                        ));
                    }
                }
            }
        }
        addresses.sort_unstable();
        return addresses.into_iter().map(|(_, _, ip)| ip).collect();
    }
    Vec::new()
}

#[cfg(not(windows))]
fn lan_ipv4_addresses() -> Vec<Ipv4Addr> {
    use std::net::{IpAddr, UdpSocket};
    let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else {
        return Vec::new();
    };
    if socket.connect("8.8.8.8:80").is_ok() {
        if let Ok(address) = socket.local_addr() {
            if let IpAddr::V4(ip) = address.ip() {
                if usable_lan_ipv4(ip) {
                    return vec![ip];
                }
            }
        }
    }
    Vec::new()
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_virtual_reserved_and_non_lan_addresses() {
        for address in [
            "198.18.0.1",
            "198.19.255.254",
            "127.0.0.1",
            "169.254.1.2",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "100.64.0.1",
            "8.8.8.8",
        ] {
            assert!(
                !super::usable_lan_ipv4(address.parse().unwrap()),
                "{address}"
            );
        }
        for octets in [
            [192, 168, 0, 1],
            [10, 0, 0, 1],
            [172, 16, 0, 1],
            [172, 31, 255, 254],
        ] {
            let address = std::net::Ipv4Addr::from(octets);
            assert!(super::usable_lan_ipv4(address), "{address}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn enumerates_windows_host_urls_without_virtual_addresses() {
        let urls = super::urls_for_port(10320);
        eprintln!("Mobile Host URLs: {urls:?}");
        assert_eq!(urls.last().unwrap(), "http://127.0.0.1:10320");
        for ip in super::lan_ipv4_addresses() {
            assert!(super::usable_lan_ipv4(ip));
        }
    }

    #[test]
    fn occupied_configured_port_gets_a_distinct_instance_listener() {
        let first = std::net::TcpListener::bind((super::BIND_ADDRESS, 0)).unwrap();
        let occupied = first.local_addr().unwrap().port();
        let second = super::bind_mobile_host_listener(occupied).unwrap();
        assert_ne!(second.local_addr().unwrap().port(), occupied);
    }

    #[test]
    fn joined_listener_thread_releases_the_configured_port_before_restart() {
        let listener = std::net::TcpListener::bind((super::BIND_ADDRESS, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let thread_stop = std::sync::Arc::clone(&stop);
        let listener_thread = std::thread::spawn(move || {
            while !thread_stop.load(std::sync::atomic::Ordering::Relaxed) {
                match listener.accept() {
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(std::time::Duration::from_millis(1));
                    }
                    Err(_) => break,
                }
            }
        });
        super::stop_listener_thread(&stop, Some(listener_thread));
        let rebound = super::bind_mobile_host_listener(port).unwrap();
        assert_eq!(rebound.local_addr().unwrap().port(), port);
    }
}
