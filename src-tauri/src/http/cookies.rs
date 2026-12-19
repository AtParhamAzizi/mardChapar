use std::{collections::BTreeMap, sync::Mutex};

use cookie_store::{Cookie, CookieStore};
use reqwest::{
    Method, Request, Url,
    header::{COOKIE, HOST, HeaderMap, HeaderName, HeaderValue, SET_COOKIE},
};

const MAX_ORIGINS: usize = 64;
const MAX_COOKIES: usize = 64;
const MAX_COOKIE_BYTES: usize = 4096;
const MAX_HEADER_BYTES: usize = 8192;

#[derive(Default)]
pub(super) struct SessionCookies(Mutex<BTreeMap<(i64, String), CookieStore>>);

impl SessionCookies {
    pub(super) fn clear(&self, workspace: i64) {
        self.0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .retain(|(owner, _), _| *owner != workspace);
    }

    pub(super) fn origin(request: &Request) -> Option<Url> {
        (request.method() != Method::CONNECT && !request.headers().contains_key(HOST))
            .then(|| request.url().clone())
    }

    pub(super) fn apply(&self, workspace: i64, url: &Url, headers: &mut HeaderMap) {
        if headers.contains_key(COOKIE) {
            return;
        }
        let stores = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let Some(jar) = stores.get(&(workspace, url.origin().ascii_serialization())) else {
            return;
        };
        let mut value = String::new();
        let mut matches = jar.matches(url);
        matches.sort_by_key(|cookie| std::cmp::Reverse(cookie.path.as_ref().len()));
        for cookie in matches {
            let (name, cookie_value) = cookie.name_value();
            if value.len() + name.len() + cookie_value.len() + 3 > MAX_HEADER_BYTES {
                break;
            }
            if !value.is_empty() {
                value.push_str("; ");
            }
            value.push_str(name);
            value.push('=');
            value.push_str(cookie_value);
        }
        if !value.is_empty()
            && let Ok(mut header) = HeaderValue::from_str(&value)
        {
            header.set_sensitive(true);
            headers.insert(COOKIE, header);
        }
    }

    pub(super) fn capture(&self, workspace: i64, url: &Url, headers: &HeaderMap) {
        let mut stores = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let key = (workspace, url.origin().ascii_serialization());
        for header in headers.get_all(SET_COOKIE).iter() {
            let Ok(raw) = header.to_str() else { continue };
            if raw.len() > MAX_COOKIE_BYTES {
                continue;
            }
            let Ok(cookie) = Cookie::parse(raw, url) else {
                continue;
            };
            if (cookie.secure() == Some(true) && url.scheme() != "https")
                || HeaderName::from_bytes(cookie.name().as_bytes()).is_err()
                || !cookie.value_trimmed().bytes().all(|byte| matches!(byte, 0x21 | 0x23..=0x2B | 0x2D..=0x3A | 0x3C..=0x5B | 0x5D..=0x7E))
            {
                continue;
            }
            if stores.len() >= MAX_ORIGINS && !stores.contains_key(&key) {
                break;
            }
            let jar = stores.entry(key.clone()).or_default();
            let domain = String::from(&cookie.domain);
            let path = cookie.path.as_ref();
            if jar.iter_any().count() >= MAX_COOKIES
                && jar.get_any(&domain, path, cookie.name()).is_none()
            {
                let expired =
                    jar.iter_any()
                        .find(|existing| existing.is_expired())
                        .map(|existing| {
                            (
                                String::from(&existing.domain),
                                existing.path.as_ref().to_owned(),
                                existing.name().to_owned(),
                            )
                        });
                if let Some((domain, path, name)) = expired {
                    jar.remove(&domain, &path, &name);
                } else {
                    continue;
                }
            }
            let _ = jar.insert(cookie.into_owned(), url);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_cookies_and_honors_expiry_and_override() {
        let jar = SessionCookies::default();
        let scope = Url::parse("http://localhost:1234/account/profile").unwrap();
        let mut incoming = HeaderMap::new();
        incoming.append(
            SET_COOKIE,
            HeaderValue::from_static("session=fixture; Path=/account; HttpOnly"),
        );
        incoming.append(
            SET_COOKIE,
            HeaderValue::from_static("secure=fixture; Path=/; Secure"),
        );
        incoming.append(
            SET_COOKIE,
            HeaderValue::from_static("other=fixture; Domain=example.com"),
        );
        jar.capture(7, &scope, &incoming);

        let outgoing = |workspace, url: &Url| {
            let mut headers = HeaderMap::new();
            jar.apply(workspace, url, &mut headers);
            headers
        };
        assert_eq!(outgoing(7, &scope)[COOKIE], "session=fixture");
        assert!(outgoing(8, &scope).is_empty());
        for address in [
            "http://localhost:1235/account/profile",
            "http://localhost:1234/accounts",
            "https://localhost:1234/account/profile",
        ] {
            assert!(outgoing(7, &Url::parse(address).unwrap()).is_empty());
        }

        let mut manual = HeaderMap::new();
        manual.insert(COOKIE, HeaderValue::from_static("manual=value"));
        jar.apply(7, &scope, &mut manual);
        assert_eq!(manual[COOKIE], "manual=value");

        incoming.clear();
        incoming.insert(
            SET_COOKIE,
            HeaderValue::from_static("session=; Path=/account; Max-Age=0"),
        );
        jar.capture(7, &scope, &incoming);
        assert!(outgoing(7, &scope).is_empty());
    }
}
