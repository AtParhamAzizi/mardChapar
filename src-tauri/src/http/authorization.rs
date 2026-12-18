use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::header::{AUTHORIZATION, HeaderMap, HeaderValue};
use serde::{Deserialize, Serialize};

use super::{Variables, valid_variable_name};

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Authorization {
    #[default]
    None,
    Basic {
        username_variable: String,
        password_variable: String,
    },
    Bearer {
        token_variable: String,
    },
}

impl Authorization {
    pub(super) fn validate(&self) -> Result<(), String> {
        let valid = |name: &str| {
            valid_variable_name(name) && name == name.trim() && !name.contains(['{', '}'])
        };
        let valid = match self {
            Self::None => true,
            Self::Basic {
                username_variable,
                password_variable,
            } => valid(username_variable) && valid(password_variable),
            Self::Bearer { token_variable } => valid(token_variable),
        };
        if !valid {
            return Err("Enter the names of session variables in Authorization.".into());
        }
        Ok(())
    }

    pub(super) fn apply(
        &self,
        headers: &mut HeaderMap,
        variables: &Variables,
    ) -> Result<(), String> {
        self.validate()?;
        if matches!(self, Self::None) {
            return Ok(());
        }
        if headers.contains_key(AUTHORIZATION) {
            return Err(
                "Disable the Authorization header row to use the Authorization tab.".into(),
            );
        }
        let value = match self {
            Self::None => return Ok(()),
            Self::Basic {
                username_variable,
                password_variable,
            } => {
                let username = credential(variables, username_variable)?;
                let password = credential(variables, password_variable)?;
                if username.is_empty() || username.contains(':') {
                    return Err(
                        "A Basic auth username must be non-empty and cannot contain a colon."
                            .into(),
                    );
                }
                format!(
                    "Basic {}",
                    STANDARD.encode(format!("{username}:{password}"))
                )
            }
            Self::Bearer { token_variable } => {
                let token = credential(variables, token_variable)?;
                if token.is_empty() || token.chars().any(char::is_whitespace) || !token.is_ascii() {
                    return Err("Use a non-empty Bearer token without whitespace.".into());
                }
                format!("Bearer {token}")
            }
        };
        let mut value =
            HeaderValue::from_str(&value).map_err(|_| "The Authorization value is invalid.")?;
        value.set_sensitive(true);
        headers.insert(AUTHORIZATION, value);
        Ok(())
    }
}

fn credential<'a>(variables: &'a Variables, name: &str) -> Result<&'a str, String> {
    let value = variables
        .get(name)
        .and_then(|value| value.as_str())
        .ok_or_else(|| format!("Set a text value for session variable: {name}"))?;
    if value.len() > 8192 || value.chars().any(char::is_control) {
        return Err(
            "Authorization values must be at most 8 KiB and contain no control characters.".into(),
        );
    }
    Ok(value)
}
