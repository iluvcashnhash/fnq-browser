use std::io::{self, Read, Write};
use std::process::ExitCode;

use fnq_wire::clean::{Answer, MAX_CLEANED, Problem};

/// `clean` answers with a report and the new file, `check` only with a report.
fn main() -> ExitCode {
    let job = std::env::args().nth(1);
    match run(job.as_deref()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

fn run(job: Option<&str>) -> io::Result<()> {
    let mut data = Vec::new();
    io::stdin().lock().take(MAX_CLEANED + 1).read_to_end(&mut data)?;
    let (answer, file) = if data.len() as u64 > MAX_CLEANED {
        (Answer::Failed(Problem::TooBig), Vec::new())
    } else {
        match job {
            Some("clean") => match fnq_clean::clean(&data) {
                Ok((report, file)) => (Answer::Done(report), file),
                Err(problem) => (Answer::Failed(problem), Vec::new()),
            },
            Some("check") => (fnq_clean::check(&data).map_or_else(Answer::Failed, Answer::Done), Vec::new()),
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        }
    };
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &answer)?;
    out.write_all(b"\n")?;
    out.write_all(&file)?;
    out.flush()
}
