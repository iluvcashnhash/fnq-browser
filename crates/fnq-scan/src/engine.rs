use std::time::Duration;

use yara_x::errors::ScanError;
use yara_x::{Compiler, MetaValue, Rule, Scanner};

use fnq_wire::{Finding, Reason};

const FILE_TIME: Duration = Duration::from_secs(60);

pub struct Engine {
    known: yara_x::Rules,
    scripts: yara_x::Rules,
    suspicious: yara_x::Rules,
}

impl Engine {
    pub fn new(rules: &fnq_wire::Rules) -> Self {
        Engine {
            known: compile(&[&rules.files, include_bytes!("../rules/fnq.yar")]),
            scripts: compile(&[&rules.scripts]),
            suspicious: compile(&[include_bytes!("../rules/suspicious.yar")]),
        }
    }

    /// How many rules came from outside. Too few means that they did not load.
    pub fn rules(&self) -> usize {
        self.known.iter().len().saturating_sub(1)
    }

    pub fn scan(&self, path: &str, data: &[u8]) -> Option<Finding> {
        // Apple applies the script rules when a script runs, so on a plain file they only warn.
        let sets = [(&self.known, true), (&self.scripts, false), (&self.suspicious, false)];
        for (rules, sure) in sets {
            if std::ptr::eq(rules, &self.scripts) && !is_script(path, data) {
                continue;
            }
            let mut scanner = Scanner::new(rules);
            scanner.set_timeout(FILE_TIME);
            let hit = match scanner.scan(data) {
                Ok(results) => results.matching_rules().next().map(|r| title(&r)),
                Err(ScanError::Timeout) => {
                    return Some(Finding::Skipped { reason: Reason::Timeout, path: path.into() });
                }
                Err(_) => return Some(Finding::Skipped { reason: Reason::Broken, path: path.into() }),
            };
            if let Some(rule) = hit {
                let path = path.into();
                return Some(if sure { Finding::Match { rule, path, file: 0 } } else { Finding::Suspicious { rule, path } });
            }
        }
        None
    }
}

/// A rule that this version cannot read is left out; the others still work.
fn compile(sources: &[&[u8]]) -> yara_x::Rules {
    let mut compiler = Compiler::new();
    compiler.relaxed_re_syntax(true);
    for (i, source) in sources.iter().enumerate() {
        compiler.new_namespace(&i.to_string());
        let _ = compiler.add_source(*source);
    }
    compiler.build()
}

fn title(rule: &Rule) -> String {
    rule.metadata()
        .find_map(|(key, value)| match value {
            MetaValue::String(s) if key == "description" => Some(s.to_owned()),
            _ => None,
        })
        .unwrap_or_else(|| rule.identifier().to_owned())
}

fn is_script(path: &str, data: &[u8]) -> bool {
    const ENDINGS: [&str; 9] = ["scpt", "scptd", "applescript", "js", "jxa", "sh", "command", "zsh", "py"];
    let ending = path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    data.starts_with(b"#!")
        || data.starts_with(b"FasdUAS")
        || data.starts_with(b"JsOsaDAS")
        || ENDINGS.contains(&ending.as_str())
}
