use std::io;
use std::process::ExitCode;

fn main() -> ExitCode {
    match fnq_scan::serve(&mut io::stdin().lock(), &mut io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}
