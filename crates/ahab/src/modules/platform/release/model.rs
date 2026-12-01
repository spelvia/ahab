//! The release notes Ahab carries: `docs/releases/<version>.md`, one per
//! version up to this one, read from the binary.

use std::borrow::Cow;

/// `docs/releases`, as it was when this Ahab was built.
#[derive(rust_embed::RustEmbed)]
#[folder = "../../docs/releases"]
struct Notes;

/// One version's notes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    pub version: semver::Version,
    /// Markdown, as written for the release.
    pub notes: String,
}

/// Every version's notes, the newest first. Files whose name is not a
/// version are left out.
pub fn releases() -> Vec<Release> {
    let mut found: Vec<Release> = Notes::iter()
        .filter_map(|name| {
            let version = semver::Version::parse(name.strip_suffix(".md")?).ok()?;
            let file = Notes::get(&name)?;
            let notes = match file.data {
                Cow::Borrowed(bytes) => String::from_utf8_lossy(bytes).into_owned(),
                Cow::Owned(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
            };
            Some(Release { version, notes })
        })
        .collect();
    found.sort_by(|a, b| b.version.cmp(&a.version));
    found
}

/// This computer's release archive, as the release workflow names it:
/// `ahab-linux-x86_64.tar.gz`. The binary is `ahab` at its root, and
/// `<name>.sha256` beside it holds its SHA-256.
pub fn archive_name() -> String {
    archive_name_for(std::env::consts::OS, std::env::consts::ARCH)
}

/// The release archive for a computer with `os` and `arch` as Rust names
/// them (`linux`, `macos`; `x86_64`, `aarch64`), as machines report them.
pub fn archive_name_for(os: &str, arch: &str) -> String {
    format!("ahab-{os}-{arch}.tar.gz")
}

/// A newer release this computer can install.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Offer {
    pub version: semver::Version,
    /// Its release page.
    pub page: String,
    /// Where its archive for this computer and the archive's SHA-256 are.
    pub archive: String,
    pub checksum: String,
    /// The archive's SHA-256 when it is known already (handed over by the
    /// server); else it is read from `checksum`.
    pub sha256: Option<String>,
    /// Its release notes (Markdown), when the list has them.
    pub notes: Option<String>,
}

/// The newest release after `current` in GitHub's list of releases that
/// has `archive` (and its checksum): no drafts, and pre-releases only when
/// asked for.
pub fn newest_offer(
    releases: &serde_json::Value,
    current: &semver::Version,
    prereleases: bool,
    archive: &str,
) -> Option<Offer> {
    let checksum = format!("{archive}.sha256");
    releases
        .as_array()?
        .iter()
        .filter(|release| release["draft"] != true)
        .filter_map(|release| {
            let version =
                semver::Version::parse(release["tag_name"].as_str()?.trim_start_matches('v'))
                    .ok()?;
            // A release candidate is a pre-release even when GitHub does not
            // mark it one (until 0.1.0, candidates are published as releases).
            if !prereleases && (release["prerelease"] == true || !version.pre.is_empty()) {
                return None;
            }
            let asset = |name: &str| {
                release["assets"].as_array()?.iter().find_map(|asset| {
                    (asset["name"] == name)
                        .then(|| asset["browser_download_url"].as_str().map(str::to_owned))
                        .flatten()
                })
            };
            Some(Offer {
                version,
                page: release["html_url"].as_str().unwrap_or_default().to_owned(),
                archive: asset(archive)?,
                checksum: asset(&checksum)?,
                sha256: None,
                notes: release["body"]
                    .as_str()
                    .map(str::trim)
                    .filter(|notes| !notes.is_empty())
                    .map(str::to_owned),
            })
        })
        .filter(|offer| offer.version > *current)
        .max_by(|a, b| a.version.cmp(&b.version))
}

/// The SHA-256 a `.sha256` file holds (`<hex>  <name>`), lower-case.
pub fn checksum_of(text: &str) -> Option<String> {
    let hex = text.split_whitespace().next()?.to_ascii_lowercase();
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit())).then_some(hex)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn carries_this_versions_notes_and_older_ones_newest_first() {
        let found = releases();
        let this = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        assert_eq!(found.first().map(|release| &release.version), Some(&this));
        assert!(
            found
                .windows(2)
                .all(|pair| pair[0].version > pair[1].version)
        );
        assert!(found.iter().all(|release| !release.notes.trim().is_empty()));
    }

    #[test]
    fn every_release_has_the_shape_its_notes_guide_sets() {
        // docs/releases/AGENTS.md: these sections, in this order; a first
        // release may add Install and Known limits.
        const SECTIONS: [&str; 6] = [
            "Highlights",
            "Changes",
            "Fixes",
            "Upgrading",
            "Install",
            "Known limits",
        ];
        for release in &releases() {
            let headings: Vec<&str> = release
                .notes
                .lines()
                .filter(|line| line.starts_with('#'))
                .collect();
            let positions: Vec<usize> = headings
                .iter()
                .map(|heading| {
                    let name = heading.strip_prefix("## ").unwrap_or_else(|| {
                        panic!("{}: only `## ` sections: {heading}", release.version)
                    });
                    SECTIONS
                        .iter()
                        .position(|known| *known == name)
                        .unwrap_or_else(|| panic!("{}: unknown section {name}", release.version))
                })
                .collect();
            assert!(
                positions.windows(2).all(|pair| pair[0] < pair[1]),
                "{}: sections out of order: {headings:?}",
                release.version
            );
            assert!(
                !release.notes.trim_start().starts_with('#'),
                "{}: starts with its one-sentence summary",
                release.version
            );
        }
    }

    fn release(tag: &str, prerelease: bool, assets: &[&str]) -> serde_json::Value {
        serde_json::json!({
            "tag_name": tag,
            "prerelease": prerelease,
            "html_url": format!("https://example/{tag}"),
            "assets": assets.iter().map(|name| serde_json::json!({
                "name": name,
                "browser_download_url": format!("https://example/{tag}/{name}"),
            })).collect::<Vec<_>>(),
        })
    }

    #[test]
    fn offers_the_newest_release_with_this_computers_archive() {
        let archive = "ahab-linux-x86_64.tar.gz";
        let both = [archive, "ahab-linux-x86_64.tar.gz.sha256"];
        let releases = serde_json::json!([
            release("v0.1.0-rc.1", false, &both),
            // Published as a release, as candidates are until 0.1.0.
            release("v0.1.0-rc.3", false, &both),
            // No checksum: not offered.
            release("v0.1.0-rc.4", false, &[archive]),
            release("v0.1.0", false, &both),
            release("v0.2.0", true, &both),
            { "tag_name": "v9.0.0", "draft": true, "assets": [] },
        ]);
        let current = semver::Version::parse("0.1.0-rc.2").unwrap();
        // Stable: releases only, never a candidate however it is marked.
        let offer = newest_offer(&releases, &current, false, archive).unwrap();
        assert_eq!(offer.version.to_string(), "0.1.0");
        assert_eq!(
            offer.archive,
            "https://example/v0.1.0/ahab-linux-x86_64.tar.gz"
        );
        assert_eq!(
            offer.checksum,
            "https://example/v0.1.0/ahab-linux-x86_64.tar.gz.sha256"
        );
        let stable_only = serde_json::json!([release("v0.1.0-rc.3", false, &both)]);
        assert!(newest_offer(&stable_only, &current, false, archive).is_none());
        // Pre-releases count when asked for.
        assert_eq!(
            newest_offer(&stable_only, &current, true, archive)
                .unwrap()
                .version
                .to_string(),
            "0.1.0-rc.3"
        );
        let pre = newest_offer(&releases, &current, true, archive).unwrap();
        assert_eq!(pre.version.to_string(), "0.2.0");
        let newest = semver::Version::parse("0.2.0").unwrap();
        assert!(newest_offer(&releases, &newest, true, archive).is_none());
        assert!(newest_offer(&releases, &current, false, "ahab-macos-aarch64.tar.gz").is_none());
    }

    #[test]
    fn reads_a_checksum_file() {
        let hex = "a".repeat(64);
        assert_eq!(
            checksum_of(&format!("{hex}  ahab.tar.gz\n")),
            Some(hex.clone())
        );
        assert_eq!(checksum_of(&hex.to_uppercase()), Some(hex));
        assert_eq!(checksum_of("not a checksum"), None);
        assert_eq!(checksum_of(""), None);
    }
}
