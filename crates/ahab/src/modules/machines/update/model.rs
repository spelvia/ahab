//! Which installations of Ahab need an update, and to what.

/// Which releases a machine is updated to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Channel {
    /// Releases only.
    Stable,
    /// Release candidates (and other pre-releases) too.
    PreRelease,
}

impl Channel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::PreRelease => "preRelease",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "stable" => Some(Self::Stable),
            "preRelease" => Some(Self::PreRelease),
            _ => None,
        }
    }

    /// The channel the server's `[update] channel` sets.
    pub fn from_prereleases(prereleases: bool) -> Self {
        if prereleases {
            Self::PreRelease
        } else {
            Self::Stable
        }
    }

    pub fn prereleases(self) -> bool {
        self == Self::PreRelease
    }
}

/// The release `newest` when it is newer than `current` (a version string,
/// unknown when it does not parse).
pub fn target(current: Option<&str>, newest: Option<&semver::Version>) -> Option<String> {
    let newest = newest?;
    match current.and_then(|current| semver::Version::parse(current).ok()) {
        Some(current) if current >= *newest => None,
        _ => Some(newest.to_string()),
    }
}

/// Whether an update to `to` that started at `started` (Unix seconds)
/// failed, from the status a machine noted (`update.json`).
pub fn failed_since(status: &serde_json::Value, to: &str, started: i64) -> Option<String> {
    let state = status["state"].as_str()?;
    let at = status["at"]
        .as_str()
        .and_then(|at| {
            time::OffsetDateTime::parse(at, &time::format_description::well_known::Rfc3339).ok()
        })?
        .unix_timestamp();
    (matches!(state, "failed" | "rolledBack") && status["to"] == to && at >= started).then(|| {
        status["message"]
            .as_str()
            .unwrap_or("The update failed.")
            .to_owned()
    })
}

/// Where a machine's update to `to` that started at `started` (Unix
/// seconds) is, from the status it noted (`update.json`).
pub struct Step<'a> {
    pub state: &'a str,
    pub downloaded: Option<u64>,
    pub total: Option<u64>,
}

pub fn step_since<'a>(status: &'a serde_json::Value, to: &str, started: i64) -> Option<Step<'a>> {
    let at = status["at"]
        .as_str()
        .and_then(|at| {
            time::OffsetDateTime::parse(at, &time::format_description::well_known::Rfc3339).ok()
        })?
        .unix_timestamp();
    (status["to"] == to && at >= started).then(|| Step {
        state: status["state"].as_str().unwrap_or_default(),
        downloaded: status["downloaded"].as_u64(),
        total: status["total"].as_u64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_channels_it_writes_and_no_others() {
        for channel in [Channel::Stable, Channel::PreRelease] {
            assert_eq!(Channel::parse(channel.as_str()), Some(channel));
        }
        assert_eq!(Channel::parse("nightly"), None);
        assert!(Channel::from_prereleases(true).prereleases());
        assert!(!Channel::from_prereleases(false).prereleases());
    }

    #[test]
    fn needs_a_newer_release_only() {
        let rc3 = semver::Version::parse("0.1.0-rc.3").unwrap();
        assert_eq!(
            target(Some("0.1.0-rc.2"), Some(&rc3)).as_deref(),
            Some("0.1.0-rc.3")
        );
        assert_eq!(target(Some("0.1.0-rc.3"), Some(&rc3)), None);
        assert_eq!(target(Some("0.2.0"), Some(&rc3)), None);
        // An unknown version is offered the newest.
        assert_eq!(target(None, Some(&rc3)).as_deref(), Some("0.1.0-rc.3"));
        assert_eq!(target(Some("0.1.0-rc.2"), None), None);
    }

    #[test]
    fn tells_how_far_this_update_is() {
        let status = serde_json::json!({
            "state": "downloading", "to": "0.1.0-rc.3", "downloaded": 1024, "total": 4096,
            "at": "2026-12-01T10:00:00Z",
        });
        let at = 1_796_119_200;
        let step = step_since(&status, "0.1.0-rc.3", at).unwrap();
        assert_eq!(
            (step.state, step.downloaded, step.total),
            ("downloading", Some(1024), Some(4096))
        );
        assert!(step_since(&status, "0.1.0-rc.3", at + 1).is_none());
        assert!(step_since(&status, "0.1.0-rc.4", at).is_none());
    }

    #[test]
    fn tells_a_failure_of_this_update_only() {
        let status = serde_json::json!({
            "state": "rolledBack", "to": "0.1.0-rc.3", "message": "it did not start",
            "at": "2026-12-01T10:00:00Z",
        });
        let at = 1_796_119_200; // 2026-12-01T10:00:00Z
        assert_eq!(
            failed_since(&status, "0.1.0-rc.3", at).as_deref(),
            Some("it did not start")
        );
        assert_eq!(failed_since(&status, "0.1.0-rc.3", at + 1), None);
        assert_eq!(failed_since(&status, "0.1.0-rc.4", at), None);
        let done = serde_json::json!({ "state": "done", "to": "0.1.0-rc.3", "at": "2026-12-01T10:00:00Z" });
        assert_eq!(failed_since(&done, "0.1.0-rc.3", at), None);
    }
}
