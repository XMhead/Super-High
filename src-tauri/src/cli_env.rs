use std::io::Write;

use anyhow::{bail, Result};
use serde::Serialize;

use crate::terminal;

pub(crate) fn handle_env(args: &mut Vec<String>, stdout: &mut dyn Write) -> Result<()> {
    if args.is_empty() || is_help(&args[0]) {
        return write_env_help(stdout);
    }

    let subcommand = args.remove(0);
    match subcommand.as_str() {
        "cli" => env_cli(args, stdout),
        "cc-switch" => cc_switch(args, stdout),
        _ => bail!("unknown env command `{subcommand}`. Run `superhigh-cli env --help`."),
    }
}

pub(crate) fn write_env_help(stdout: &mut dyn Write) -> Result<()> {
    writeln!(
        stdout,
        "Usage:
  superhigh-cli env cli [--json]
  superhigh-cli env cc-switch [status|providers|profiles|usage] [--json]
"
    )?;
    Ok(())
}

fn env_cli(args: &mut Vec<String>, stdout: &mut dyn Write) -> Result<()> {
    let json = take_flag(args, "--json");
    ensure_no_unexpected_options(args)?;
    ensure_no_positionals(args)?;

    let environments = terminal::detect_cli_environments();
    if json {
        return write_json(stdout, &environments);
    }

    writeln!(stdout, "CLI environments:")?;
    for environment in environments {
        let status = if environment.available {
            "OK"
        } else {
            "MISSING"
        };
        let detail = environment
            .resolved_path
            .as_deref()
            .or(environment.issue.as_deref())
            .unwrap_or("-");
        writeln!(
            stdout,
            "[{}] {} ({}) - {}",
            status, environment.name, environment.command, detail
        )?;
    }
    Ok(())
}

fn cc_switch(args: &mut Vec<String>, stdout: &mut dyn Write) -> Result<()> {
    use serde_json::json;
    use superhigh_desktop_status::{cc_switch, providers, usage};

    if args.len() == 1 && is_help(&args[0]) {
        return write_env_help(stdout);
    }
    take_flag(args, "--json");
    let operation = args.first().map(String::as_str).unwrap_or("status");
    if args.len() > 1 {
        bail!("unexpected arguments for env cc-switch");
    }
    match operation {
        "status" => write_json(stdout, &cc_switch::detect()),
        "providers" => {
            // The channel probe also consumes credentials. Only expose catalog fields to agents.
            let catalog: Vec<_> = providers::list_cc_providers().into_iter().map(|p| json!({
                "app": p.app, "id": p.id, "name": p.name, "model": p.model, "isCurrent": p.is_current,
            })).collect();
            write_json(stdout, &catalog)
        }
        "profiles" => write_json(stdout, &providers::list_cc_profiles()),
        "usage" => {
            let report = usage::load_usage_stats();
            if let Some(error) = report.error {
                bail!("{error}");
            }
            let mut requests = 0i64;
            let mut input = 0i64;
            let mut output = 0i64;
            let mut cache_read = 0i64;
            let mut cache_creation = 0i64;
            for row in report.daily {
                requests += row.request_count;
                input += row.input_tokens;
                output += row.output_tokens;
                cache_read += row.cache_read_tokens;
                cache_creation += row.cache_creation_tokens;
            }
            write_json(
                stdout,
                &json!({
                    "available": report.available, "requestCount": requests, "inputTokens": input,
                    "outputTokens": output, "cacheReadTokens": cache_read, "cacheCreationTokens": cache_creation,
                }),
            )
        }
        _ => bail!(
            "unknown CC Switch operation `{operation}`. Run `superhigh-cli env cc-switch --help`."
        ),
    }
}

fn take_flag(args: &mut Vec<String>, name: &str) -> bool {
    let mut found = false;
    let mut index = 0;
    while index < args.len() {
        if args[index] == name {
            found = true;
            args.remove(index);
            continue;
        }
        index += 1;
    }
    found
}

fn ensure_no_unexpected_options(args: &[String]) -> Result<()> {
    if let Some(option) = args.iter().find(|arg| arg.starts_with('-')) {
        bail!("unknown option `{option}`");
    }
    Ok(())
}

fn ensure_no_positionals(args: &[String]) -> Result<()> {
    if let Some(value) = args.first() {
        bail!("unexpected argument `{value}`");
    }
    Ok(())
}

fn write_json<T: Serialize>(stdout: &mut dyn Write, value: &T) -> Result<()> {
    serde_json::to_writer_pretty(&mut *stdout, value)?;
    writeln!(stdout)?;
    Ok(())
}

fn is_help(value: &str) -> bool {
    matches!(value, "help" | "-h" | "--help")
}
