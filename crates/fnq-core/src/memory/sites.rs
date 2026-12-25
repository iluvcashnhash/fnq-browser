//! Which pages are never remembered by themselves, judged by the address alone. When in doubt, a page is left out.

use url::{Host, Url};

use crate::{Error, Result, api::MAX_URL};

const LIST: &str = include_str!("../../../../extension/lists/private.txt");
/// Anywhere in the name of a site.
const INSIDE: [(&str, &str); 2] = [("bank", "bank"), ("mail", "mail")];
/// Only as a whole part between dots or hyphens.
const PARTS: [(&str, &str); 24] = [
    ("pay", "bank"), ("payment", "bank"), ("payments", "bank"), ("wallet", "bank"), ("billing", "bank"),
    ("login", "signin"), ("signin", "signin"), ("sso", "signin"), ("auth", "signin"), ("oauth", "signin"), ("id", "signin"), ("passport", "signin"),
    ("account", "account"), ("accounts", "account"), ("my", "account"), ("lk", "account"), ("cabinet", "account"), ("admin", "account"), ("intranet", "account"),
    ("clinic", "health"), ("clinica", "health"), ("hospital", "health"), ("health", "health"), ("med", "health"),
];
const PATHS: [&str; 34] = [
    "login", "signin", "sign-in", "sign_in", "signup", "sign-up", "logout", "auth", "oauth", "sso", "password", "account", "accounts", "my-account", "my",
    "cabinet", "lk", "cart", "basket", "checkout", "payment", "payments", "order", "orders", "billing", "invoice", "invoices", "inbox", "messages",
    "settings", "preferences", "admin", "wp-admin", "dashboard",
];
const TRACKING: [&str; 14] = ["gclid", "gbraid", "wbraid", "fbclid", "yclid", "ysclid", "msclkid", "dclid", "_openstat", "igshid", "mc_cid", "mc_eid", "ref_src", "_ga"];
const SECRET: [&str; 7] = ["token", "secret", "passw", "pwd", "signature", "session", "otp"];
const SECRET_WHOLE: [&str; 3] = ["sig", "auth", "sid"];

pub fn parse(address: &str) -> Result<Url> {
    if address.len() > MAX_URL {
        return Err(Error::Invalid("the address is too long"));
    }
    let url = Url::parse(address).map_err(|_| Error::Invalid("not an address"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err(Error::Invalid("not a web page"));
    }
    Ok(url)
}

/// The address without what tells nothing about the page: who sent the visitor, sessions, and the place in the page.
pub fn plain(url: &Url) -> String {
    let mut out = url.clone();
    let _ = out.set_username("");
    let _ = out.set_password(None);
    // Some sites keep the whole address of a page behind the sign.
    if !url.fragment().is_some_and(|f| f.starts_with('/') || f.starts_with("!/")) {
        out.set_fragment(None);
    }
    let kept: Vec<(String, String)> = url.query_pairs().filter(|(name, _)| !is_noise(name)).map(|(a, b)| (a.into_owned(), b.into_owned())).collect();
    out.set_query(None);
    if !kept.is_empty() {
        out.query_pairs_mut().extend_pairs(kept);
    }
    out.into()
}

fn is_noise(name: &str) -> bool {
    let name = name.to_lowercase();
    name.starts_with("utm_") || TRACKING.contains(&name.as_str()) || SECRET_WHOLE.contains(&name.as_str()) || SECRET.iter().any(|s| name.contains(s))
}

/// `site` itself or something below it.
pub fn covers(site: &str, host: &str) -> bool {
    host == site || host.strip_suffix(site).is_some_and(|rest| rest.ends_with('.'))
}

/// Why this address is left out.
pub fn left_out(url: &Url) -> Option<&'static str> {
    let host = match url.host()? {
        Host::Domain(name) => name.trim_end_matches('.').to_lowercase(),
        _ => return Some("local"),
    };
    if !host.contains('.') || [".local", ".localhost", ".internal", ".lan", ".home.arpa", ".onion"].iter().any(|end| host.ends_with(end)) {
        return Some("local");
    }
    let path = url.path().to_lowercase();
    if let Some(kind) = listed(&host, &path) {
        return Some(kind);
    }
    if let Some((_, kind)) = INSIDE.iter().find(|(word, _)| host.contains(word)) {
        return Some(kind);
    }
    // The ending of a name is a country or a kind, not a word: `.id` is Indonesia.
    let front = host.rsplit_once('.').map_or("", |(front, _)| front);
    if let Some((_, kind)) = front.split(['.', '-']).find_map(|part| PARTS.iter().find(|(word, _)| *word == part)) {
        return Some(kind);
    }
    if path.split('/').any(|part| PATHS.contains(&part)) {
        return Some("account");
    }
    // The way back from a sign-in.
    let has = |name: &str| url.query_pairs().any(|(n, _)| n == name);
    (has("code") && has("state")).then_some("signin")
}

fn listed(host: &str, path: &str) -> Option<&'static str> {
    let mut kind = None;
    for line in LIST.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            kind = Some(name);
            continue;
        }
        let (site, start) = line.find('/').map_or((line, ""), |at| line.split_at(at));
        let below = path.strip_prefix(start).is_some_and(|rest| start.is_empty() || rest.is_empty() || rest.starts_with('/'));
        if covers(site, host) && below {
            return kind;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn why(address: &str) -> Option<&'static str> {
        left_out(&parse(address).unwrap())
    }

    #[test]
    fn private_pages_are_left_out() {
        for (address, kind) in [
            ("https://online.sberbank.ru/x", "bank"), ("https://www.tbank.ru/", "bank"), ("https://mybank.example/", "bank"), ("https://pay.shop.example/1", "bank"),
            ("https://mail.google.com/mail/u/0", "mail"), ("https://e.mail.ru/inbox", "mail"), ("https://webmail.firm.example/", "mail"),
            ("https://web.telegram.org/k/", "chat"), ("https://vk.com/im", "chat"), ("https://vk.com/im/1", "chat"),
            ("https://www.gosuslugi.ru/", "state"), ("https://city-clinic.example/", "health"), ("https://docs.google.com/document/d/1", "documents"),
            ("https://accounts.google.com/x", "signin"), ("https://id.shop.example/", "signin"), ("https://lk.house.example/", "account"),
            ("https://shop.example/cart", "account"), ("https://shop.example/Account/me", "account"), ("https://shop.example/a/checkout/2", "account"),
            ("https://shop.example/back?code=1&state=2", "signin"), ("https://www.google.com/search?q=x", "search"),
            ("http://localhost:3000/", "local"), ("http://router/", "local"), ("http://nas.local/", "local"), ("http://192.168.1.1/", "local"), ("http://[::1]/", "local"),
        ] {
            assert_eq!(why(address), Some(kind), "{address}");
        }
    }

    #[test]
    fn ordinary_pages_are_not() {
        for address in [
            "https://ru.wikipedia.org/wiki/Лиса", "https://news.example.id/today", "https://shop.com.my/item", "https://vk.com/imgur", "https://google.com/about",
            "https://identity-theft.example/story", "https://example.com/my-story", "https://example.com/orderly", "https://notmax.ru/a",
        ] {
            assert_eq!(why(address), None, "{address}");
        }
    }

    #[test]
    fn one_page_has_one_address() {
        let same = |a: &str| plain(&parse(a).unwrap());
        assert_eq!(same("https://a.example/x?utm_source=1&b=2&fbclid=3#part"), "https://a.example/x?b=2");
        assert_eq!(same("https://me:pw@a.example/x?access_token=1"), "https://a.example/x");
        assert_eq!(same("https://a.example/#/news/1"), "https://a.example/#/news/1");
        assert_eq!(same("https://a.example/x?id=1"), "https://a.example/x?id=1");
        assert!(parse("file:///etc/passwd").is_err() && parse("chrome://x/").is_err() && parse("x").is_err());
    }
}
