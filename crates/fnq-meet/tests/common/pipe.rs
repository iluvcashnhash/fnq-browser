//! A connection inside one program, for tests: it can break at any place.

use std::io::{Error, ErrorKind, Read, Result, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};

pub struct Pipe {
    out: Option<Sender<Vec<u8>>>,
    from: Receiver<Vec<u8>>,
    rest: Vec<u8>,
    /// How many more pieces both sides may write together.
    left: Arc<AtomicUsize>,
    /// Everything that this side has written.
    pub said: Arc<Mutex<Vec<u8>>>,
    /// Runs once, before this side writes the piece with this number.
    pub at: Option<(usize, Box<dyn FnOnce() + Send>)>,
    pieces: usize,
}

/// Both ends. After `pieces` writes of both sides together the connection breaks.
pub fn pipe(pieces: usize) -> (Pipe, Pipe) {
    let ((a, from_a), (b, from_b)) = (channel(), channel());
    let left = Arc::new(AtomicUsize::new(pieces));
    let end = |out, from| Pipe { out: Some(out), from, rest: Vec::new(), left: left.clone(), said: Arc::default(), at: None, pieces: 0 };
    (end(a, from_b), end(b, from_a))
}

impl Write for Pipe {
    fn write(&mut self, bytes: &[u8]) -> Result<usize> {
        if let Some((_, f)) = self.at.take_if(|(at, _)| *at == self.pieces) {
            f();
        }
        self.pieces += 1;
        if self.left.fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1)).is_err() {
            self.out = None;
        }
        let broken = || Error::from(ErrorKind::BrokenPipe);
        self.out.as_ref().ok_or_else(broken)?.send(bytes.to_vec()).map_err(|_| broken())?;
        self.said.lock().map_err(|_| broken())?.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> Result<()> {
        Ok(())
    }
}

impl Read for Pipe {
    fn read(&mut self, bytes: &mut [u8]) -> Result<usize> {
        while self.rest.is_empty() {
            let Ok(more) = self.from.recv() else { return Ok(0) };
            self.rest = more;
        }
        let n = bytes.len().min(self.rest.len());
        bytes[..n].copy_from_slice(&self.rest[..n]);
        self.rest.drain(..n);
        Ok(n)
    }
}
