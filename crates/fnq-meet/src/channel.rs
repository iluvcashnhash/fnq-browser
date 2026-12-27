//! A Noise connection over anything that reads and writes.
//!
//! The first byte says what follows: a phone with a code, or a known one. Then come Noise messages, each with its
//! length in two bytes. Inside, a message of fnq has its length in four bytes and may go over many of them.
//!
//! To pair, the pattern is `XXpsk0+psk3`. With `psk3` alone the computer would have to answer the very first
//! message of anybody, because only the third one proves that the other side has read the code.

use std::io::{Read, Write};

use snow::{Builder, HandshakeState, TransportState};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

const PAIR: &str = "Noise_XXpsk0+psk3_25519_ChaChaPoly_SHA256";
const KNOWN: &str = "Noise_KK_25519_ChaChaPoly_SHA256";
const TIE: &[u8] = b"fnq-meet 1";
/// The largest message of Noise, and what fits into it besides the seal.
const FRAME: usize = 65_535;
const INSIDE: usize = FRAME - 16;
/// No message before both sides know each other is longer.
const GREETING: usize = 256;

pub type Secret = Zeroizing<[u8; 32]>;

pub struct Channel<S> {
    stream: S,
    noise: TransportState,
    /// The other device.
    pub them: [u8; 32],
}

/// How a device answers those who connect.
pub struct Door<'a> {
    pub own: &'a [u8; 32],
    /// The secret of the code on the screen, while it is valid.
    pub secret: Option<Secret>,
    /// Those who were here before.
    pub known: Vec<[u8; 32]>,
}

fn noise(_: snow::Error) -> Error {
    Error::Rules("a message cannot be opened")
}

/// A new pair of keys: the private one and the public one.
pub fn keys() -> Result<(Secret, [u8; 32])> {
    let pair = builder(KNOWN)?.generate_keypair().map_err(|_| Error::Core(fnq_core::Error::Random))?;
    let private = Zeroizing::new(pair.private);
    let fit = |k: &[u8]| k.try_into().map_err(|_| Error::Core(fnq_core::Error::Random));
    Ok((Zeroizing::new(fit(&private)?), fit(&pair.public)?))
}

fn builder<'a>(pattern: &str) -> Result<Builder<'a>> {
    Ok(Builder::new(pattern.parse().map_err(noise)?))
}

fn pairing<'a>(own: &'a [u8; 32], secret: &'a [u8; 32]) -> Result<Builder<'a>> {
    builder(PAIR)?.prologue(TIE).and_then(|b| b.local_private_key(own)).and_then(|b| b.psk(0, secret)).and_then(|b| b.psk(3, secret)).map_err(noise)
}

fn knowing<'a>(own: &'a [u8; 32], them: &'a [u8; 32]) -> Result<Builder<'a>> {
    builder(KNOWN)?.prologue(TIE).and_then(|b| b.local_private_key(own)).and_then(|b| b.remote_public_key(them)).map_err(noise)
}

fn put(stream: &mut impl Write, frame: &[u8]) -> Result<()> {
    let length = u16::try_from(frame.len()).map_err(|_| Error::Rules("a message is too long"))?;
    // In one piece, so that a small message is one packet.
    stream.write_all(&[&length.to_be_bytes(), frame].concat())?;
    stream.flush()?;
    Ok(())
}

fn get(stream: &mut impl Read, most: usize) -> Result<Vec<u8>> {
    let mut length = [0; 2];
    stream.read_exact(&mut length)?;
    let length = usize::from(u16::from_be_bytes(length));
    if length > most {
        return Err(Error::Rules("a message is too long"));
    }
    let mut frame = vec![0; length];
    stream.read_exact(&mut frame)?;
    Ok(frame)
}

fn say(state: &mut HandshakeState, stream: &mut impl Write) -> Result<()> {
    let mut frame = [0; GREETING];
    let length = state.write_message(&[], &mut frame).map_err(noise)?;
    put(stream, &frame[..length])
}

fn hear(state: &mut HandshakeState, frame: &[u8]) -> Result<()> {
    state.read_message(frame, &mut [0; GREETING]).map(drop).map_err(noise)
}

fn remote(state: &HandshakeState) -> Result<[u8; 32]> {
    state.get_remote_static().and_then(|k| k.try_into().ok()).ok_or(Error::Rules("no key"))
}

impl<S: Read + Write> Channel<S> {
    /// The phone with a code. `them` is the key in it, and only that computer hears who the phone is.
    pub fn pair(mut stream: S, own: &[u8; 32], secret: &[u8; 32], them: &[u8; 32]) -> Result<Self> {
        let mut state = pairing(own, secret)?.build_initiator().map_err(noise)?;
        stream.write_all(&[1])?;
        say(&mut state, &mut stream)?;
        let frame = get(&mut stream, GREETING)?;
        hear(&mut state, &frame)?;
        if remote(&state)? != *them {
            return Err(Error::OtherComputer);
        }
        say(&mut state, &mut stream)?;
        Self::ready(stream, state)
    }

    /// The phone that was here before.
    pub fn meet(mut stream: S, own: &[u8; 32], them: &[u8; 32]) -> Result<Self> {
        let mut state = knowing(own, them)?.build_initiator().map_err(noise)?;
        stream.write_all(&[2])?;
        say(&mut state, &mut stream)?;
        let frame = get(&mut stream, GREETING)?;
        hear(&mut state, &frame)?;
        Self::ready(stream, state)
    }

    /// The computer. Whoever has neither the code nor a known key does not get a single byte. Tells whether it came with the code.
    pub fn open(mut stream: S, door: &Door) -> Result<(Self, bool)> {
        let mut kind = [0];
        stream.read_exact(&mut kind)?;
        let first = get(&mut stream, GREETING)?;
        match (kind, &door.secret) {
            ([1], Some(secret)) => {
                let mut state = pairing(door.own, secret)?.build_responder().map_err(noise)?;
                hear(&mut state, &first).map_err(|_| Error::Stranger)?;
                say(&mut state, &mut stream)?;
                let frame = get(&mut stream, GREETING)?;
                hear(&mut state, &frame)?;
                Ok((Self::ready(stream, state)?, true))
            }
            ([2], _) => {
                for them in &door.known {
                    // Each try begins anew, so that one that failed leaves no trace in the next.
                    let mut state = knowing(door.own, them)?.build_responder().map_err(noise)?;
                    if hear(&mut state, &first).is_ok() {
                        say(&mut state, &mut stream)?;
                        return Ok((Self::ready(stream, state)?, false));
                    }
                }
                Err(Error::Stranger)
            }
            _ => Err(Error::Stranger),
        }
    }

    fn ready(stream: S, state: HandshakeState) -> Result<Self> {
        let them = remote(&state)?;
        Ok(Channel { stream, noise: state.into_transport_mode().map_err(noise)?, them })
    }

    pub fn send(&mut self, message: &[u8]) -> Result<()> {
        let length = u32::try_from(message.len()).map_err(|_| Error::Rules("a message is too long"))?;
        let mut frame = vec![0; FRAME];
        let mut first = Zeroizing::new(length.to_be_bytes().to_vec());
        let (now, later) = message.split_at(message.len().min(INSIDE - 4));
        first.extend_from_slice(now);
        for part in std::iter::once(first.as_slice()).chain(later.chunks(INSIDE)) {
            let length = self.noise.write_message(part, &mut frame).map_err(noise)?;
            put(&mut self.stream, &frame[..length])?;
        }
        Ok(())
    }

    /// The next message, if it is not longer than `most`.
    pub fn receive(&mut self, most: usize) -> Result<Zeroizing<Vec<u8>>> {
        let mut out = Zeroizing::new(Vec::new());
        let mut plain = Zeroizing::new(vec![0; FRAME]);
        let mut whole = None;
        loop {
            let frame = get(&mut self.stream, FRAME)?;
            let length = self.noise.read_message(&frame, &mut plain).map_err(noise)?;
            let mut part = &plain[..length];
            let whole = match whole {
                Some(whole) => whole,
                None => {
                    let (size, rest) = part.split_first_chunk::<4>().ok_or(Error::Rules("a message without a length"))?;
                    part = rest;
                    let size = u32::from_be_bytes(*size) as usize;
                    if size > most {
                        return Err(Error::Rules("a message is too long"));
                    }
                    *whole.insert(size)
                }
            };
            // An empty part would go on for ever.
            if out.len() + part.len() > whole || (part.is_empty() && whole > 0) {
                return Err(Error::Rules("a message has another length than it says"));
            }
            out.extend_from_slice(part);
            if out.len() == whole {
                return Ok(out);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::*;
    use crate::pipe::{Pipe, pipe};

    fn talk(door: impl FnOnce(&[u8; 32], [u8; 32]) -> (Option<Secret>, Vec<[u8; 32]>), phone: impl FnOnce(Pipe, &[u8; 32], [u8; 32]) -> Result<Channel<Pipe>> + Send) -> (Result<(Channel<Pipe>, bool)>, Result<Channel<Pipe>>, Vec<u8>) {
        let ((pc, pc_open), (own, own_open)) = (keys().unwrap(), keys().unwrap());
        let (secret, known) = door(&pc, own_open);
        let (a, b) = pipe(usize::MAX);
        let said = a.said.clone();
        thread::scope(|s| {
            let phone = s.spawn(move || phone(b, &own, pc_open));
            let computer = Channel::open(a, &Door { own: &pc, secret, known });
            let phone = phone.join().unwrap();
            let said = said.lock().unwrap().clone();
            (computer, phone, said)
        })
    }

    const CODE: [u8; 32] = [5; 32];

    #[test]
    fn a_phone_with_the_code_and_a_known_phone_get_through() {
        let paired = talk(|_, _| (Some(CODE.into()), vec![]), |s, own, pc| Channel::pair(s, own, &CODE, &pc));
        let known = talk(|_, phone| (None, vec![[9; 32], phone]), |s, own, pc| Channel::meet(s, own, &pc));
        for ((computer, phone, _), by_code) in [(paired, true), (known, false)] {
            let ((mut computer, code), mut phone) = (computer.unwrap(), phone.unwrap());
            assert_eq!(code, by_code);
            for message in [vec![], b"x".to_vec(), vec![7; INSIDE - 4], vec![7; INSIDE - 3], vec![8; 300_000]] {
                phone.send(&message).unwrap();
                assert_eq!(*computer.receive(300_000).unwrap(), message);
                computer.send(&message).unwrap();
                assert_eq!(*phone.receive(300_000).unwrap(), message);
            }
            phone.send(&[1; 11]).unwrap();
            assert!(matches!(computer.receive(10), Err(Error::Rules(_))));
        }
    }

    #[test]
    fn a_stranger_does_not_get_a_single_byte() {
        let wrong = |code: [u8; 32]| move |s, own: &[u8; 32], pc| Channel::pair(s, own, &code, &pc);
        for (computer, phone, said) in [
            talk(|_, _| (Some(CODE.into()), vec![]), wrong([6; 32])),
            talk(|_, _| (None, vec![]), wrong(CODE)),
            talk(|_, _| (Some(CODE.into()), vec![[9; 32]]), |s, own, pc| Channel::meet(s, own, &pc)),
            talk(|_, phone| (None, vec![phone]), |s, own, _| Channel::meet(s, own, &[9; 32])),
        ] {
            assert!(matches!(computer, Err(Error::Stranger)));
            assert!(phone.is_err());
            assert!(said.is_empty(), "{said:?}");
        }
        for noise in [&b"GET / HTTP/1.1\r\n\r\n"[..], &[1, 0, 0], &[2, 0, 0], &[1, 255, 255], &[9, 0, 1, 0], &[]] {
            let (a, mut b) = pipe(usize::MAX);
            let said = a.said.clone();
            b.write_all(noise).unwrap();
            drop(b);
            assert!(Channel::open(a, &Door { own: &[3; 32], secret: Some(CODE.into()), known: vec![[9; 32]] }).is_err());
            assert!(said.lock().unwrap().is_empty());
        }
    }

    #[test]
    fn a_phone_does_not_tell_another_computer_who_it_is() {
        let (computer, phone, _) = talk(|_, _| (Some(CODE.into()), vec![]), |s, own, _| Channel::pair(s, own, &CODE, &[9; 32]));
        assert!(matches!(phone, Err(Error::OtherComputer)));
        assert!(computer.is_err());
    }

    #[test]
    fn a_changed_or_repeated_message_is_refused() {
        for spoil in 0..3 {
            let (computer, phone, _) = talk(|_, _| (Some(CODE.into()), vec![]), |s, own, pc| Channel::pair(s, own, &CODE, &pc));
            let ((mut computer, _), mut phone) = (computer.unwrap(), phone.unwrap());
            let mark = phone.stream.said.lock().unwrap().len();
            phone.send(b"hello").unwrap();
            let mut frame = phone.stream.said.lock().unwrap()[mark..].to_vec();
            match spoil {
                0 => assert_eq!(*computer.receive(10).unwrap(), b"hello"),
                1 => {
                    computer.receive(10).unwrap();
                    phone.stream.write_all(&frame).unwrap();
                    assert!(computer.receive(10).is_err());
                }
                _ => {
                    computer.receive(10).unwrap();
                    frame[4] ^= 1;
                    phone.stream.write_all(&frame).unwrap();
                    assert!(computer.receive(10).is_err());
                }
            }
        }
    }
}
