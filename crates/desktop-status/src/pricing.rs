//! Model rates come exclusively from CC Switch's local database, opened read-only.
use std::{collections::BTreeMap, hash::{Hash, Hasher}};
use rusqlite::Connection;

#[derive(Clone, Default)]
pub struct ModelPricing(BTreeMap<String, [f64; 4]>);

impl ModelPricing {
    pub fn load() -> Self {
        crate::open_cc_switch_readonly()
            .and_then(|conn| Self::from_connection(&conn).ok()).unwrap_or_default()
    }

    pub fn from_connection(conn: &Connection) -> rusqlite::Result<Self> {
        let mut stmt = conn.prepare("SELECT model_id, CAST(input_cost_per_million AS TEXT), CAST(output_cost_per_million AS TEXT), CAST(cache_read_cost_per_million AS TEXT), CAST(cache_creation_cost_per_million AS TEXT) FROM model_pricing ORDER BY model_id")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, [row.get::<_, String>(1)?, row.get(2)?, row.get(3)?, row.get(4)?]))
        })?;
        let mut prices = BTreeMap::new();
        for row in rows {
            let (model, raw) = row?;
            let parsed: Option<Vec<f64>> = raw.iter().map(|value| value.parse::<f64>().ok().filter(|v| v.is_finite() && *v >= 0.0)).collect();
            if let Some(rates) = parsed { prices.insert(model.to_ascii_lowercase(), [rates[0], rates[1], rates[2], rates[3]]); }
        }
        Ok(Self(prices))
    }

    pub fn revision(&self) -> u64 {
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        for (model, rates) in &self.0 {
            model.hash(&mut hash);
            for rate in rates { rate.to_bits().hash(&mut hash); }
        }
        hash.finish()
    }

    /// Counts are fresh input, output, cache read and cache creation respectively.
    /// Unknown models stay unknown; never guess a price from a different model.
    pub fn estimate(&self, model: &str, tokens: [u64; 4]) -> Option<f64> {
        let rates = self.0.get(&model.trim().to_ascii_lowercase())?;
        let cost = tokens.iter().zip(rates).map(|(count, rate)| *count as f64 * rate / 1_000_000.0).sum::<f64>();
        cost.is_finite().then_some(cost)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_all_four_rates_and_rejects_invalid_or_missing_prices() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE model_pricing(model_id TEXT, input_cost_per_million TEXT, output_cost_per_million TEXT, cache_read_cost_per_million TEXT, cache_creation_cost_per_million TEXT);
            INSERT INTO model_pricing VALUES ('gpt-6.1-sol','2','10','0.10','2.50'), ('bad','oops','1','0','0'), ('negative','-1','1','0','0'), ('infinite','inf','1','0','0'), ('free','0','0','0','0');").unwrap();
        let prices = ModelPricing::from_connection(&conn).unwrap();
        // Screenshot request: 1,381 fresh input, 452 output, 310K cache hits.
        assert!((prices.estimate("GPT-6.1-SOL", [1381,452,310000,0]).unwrap() - 0.038282).abs() < 1e-12);
        assert!((prices.estimate("gpt-6.1-sol", [0,0,0,1000000]).unwrap() - 2.5).abs() < 1e-12);
        for model in ["unknown", "bad", "negative", "infinite"] { assert_eq!(prices.estimate(model, [1;4]), None); }
        assert_eq!(prices.estimate("free", [1;4]), Some(0.0));
        conn.execute("UPDATE model_pricing SET input_cost_per_million='3' WHERE model_id='gpt-6.1-sol'", []).unwrap();
        assert_ne!(prices.revision(), ModelPricing::from_connection(&conn).unwrap().revision());
    }
}
