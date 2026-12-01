//! Updating Ahab on this computer: the newest release, downloaded and
//! checked against its SHA-256, swapped in for the running binary with the
//! old one kept, and put back when the new one does not start. Restarting
//! is the caller's (the command line knows the service manager).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::modules::platform::release::api::{InstallDto, InstallStateDto};
use crate::modules::platform::release::model::{self, Offer};
use crate::shared::error::ServiceError;

const DOWNLOAD_TIMEOUT: Duration = Duration::from_mins(10);
/// How often a download notes how far it is.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// Reads `response`'s body, telling `progress` the bytes so far and the
/// total (when the server said) every [`PROGRESS_EVERY`], and at the end.
async fn read_body(
    mut response: reqwest::Response,
    progress: &(dyn Fn(u64, Option<u64>) + Sync),
) -> Result<Vec<u8>, ServiceError> {
    let total = response.content_length();
    let mut body = Vec::with_capacity(total.map_or(0, |total| total.min(512 << 20) as usize));
    let mut told = std::time::Instant::now();
    progress(0, total);
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| failed("the download broke off", error))?
    {
        body.extend_from_slice(&chunk);
        if told.elapsed() >= PROGRESS_EVERY {
            progress(body.len() as u64, total);
            told = std::time::Instant::now();
        }
    }
    progress(body.len() as u64, total);
    Ok(body)
}

fn failed(what: &str, error: impl std::fmt::Display) -> ServiceError {
    ServiceError::Internal(format!("{what}: {error}"))
}

pub struct Updater {
    /// GitHub's list of Ahab's releases, or a stand-in for it.
    releases: String,
    prereleases: bool,
    /// The binary being replaced: the one that runs.
    exe: PathBuf,
    data_dir: PathBuf,
    client: reqwest::Client,
    /// Sent as `Authorization: Bearer`: a machine's credential, when it
    /// downloads through its server.
    token: Option<String>,
}

impl Updater {
    pub fn new(releases: String, prereleases: bool, exe: PathBuf, data_dir: PathBuf) -> Self {
        Self {
            releases,
            prereleases,
            exe,
            data_dir,
            client: reqwest::Client::new(),
            token: None,
        }
    }

    /// Downloads carry `token` (a machine's credential for its server).
    #[must_use]
    pub fn with_token(mut self, token: Option<String>) -> Self {
        self.token = token;
        self
    }

    pub fn current() -> semver::Version {
        semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap_or(semver::Version::new(0, 0, 0))
    }

    /// The newest release after this one with an archive for this computer.
    pub async fn offer(&self) -> Result<Option<Offer>, ServiceError> {
        let releases: serde_json::Value = self
            .get(&self.releases)
            .await?
            .json()
            .await
            .map_err(|error| failed("unreadable releases", error))?;
        Ok(model::newest_offer(
            &releases,
            &Self::current(),
            self.prereleases,
            &model::archive_name(),
        ))
    }

    async fn get(&self, url: &str) -> Result<reqwest::Response, ServiceError> {
        let mut request = self.client.get(url);
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        request
            .header("User-Agent", format!("Ahab/{}", env!("CARGO_PKG_VERSION")))
            .header("Accept", "application/vnd.github+json")
            .timeout(DOWNLOAD_TIMEOUT)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| failed(&format!("cannot download {url}"), error))
    }

    /// Downloads `offer`'s archive, checks it against its SHA-256, and puts
    /// its binary next to the running one, checked that it starts and is
    /// the offered version. Nothing that runs changes.
    pub async fn stage(&self, offer: &Offer) -> Result<PathBuf, ServiceError> {
        let expected = match &offer.sha256 {
            Some(known) => model::checksum_of(known),
            None => model::checksum_of(
                &self
                    .get(&offer.checksum)
                    .await?
                    .text()
                    .await
                    .map_err(|error| failed("unreadable checksum", error))?,
            ),
        }
        .ok_or_else(|| failed("unreadable checksum", &offer.checksum))?;
        let to = offer.version.to_string();
        let archive = read_body(self.get(&offer.archive).await?, &|downloaded, total| {
            self.note_progress(&to, downloaded, total);
        })
        .await?;
        self.note(InstallStateDto::Verifying, &to, None);
        let actual = hex(&archive);
        if actual != expected {
            return Err(ServiceError::Conflict {
                code: "checksum_mismatch",
                message: format!(
                    "The download does not match its SHA-256 ({actual}, not {expected}); \
                     nothing was installed."
                ),
            });
        }
        let staged = self.sibling(&format!(".ahab-{}.new", offer.version));
        let target = staged.clone();
        tokio::task::spawn_blocking(move || unpack(&archive, &target))
            .await
            .map_err(|error| failed("unpacking stopped", error))??;
        let version = binary_version(&staged).await?;
        if version != offer.version.to_string() {
            let _ = std::fs::remove_file(&staged);
            return Err(failed(
                "the new binary is not the offered version",
                format!("{version}, not {}", offer.version),
            ));
        }
        Ok(staged)
    }

    /// Puts `staged` where the running binary is, keeping the running one
    /// in `<data dir>/updates/ahab-<version>`; that copy is returned.
    pub fn swap(&self, staged: &Path) -> Result<PathBuf, ServiceError> {
        let kept_in = self.data_dir.join("updates");
        std::fs::create_dir_all(&kept_in)
            .map_err(|error| failed("cannot keep the old binary", error))?;
        let backup = kept_in.join(format!("ahab-{}", env!("CARGO_PKG_VERSION")));
        std::fs::copy(&self.exe, &backup)
            .map_err(|error| failed("cannot keep the old binary", error))?;
        // A rename on the same disk: the binary is the old one or the new
        // one, never half of either.
        std::fs::rename(staged, &self.exe)
            .map_err(|error| failed("cannot put the new binary in place", error))?;
        Ok(backup)
    }

    /// Puts the kept binary back where the running one is.
    pub fn restore(&self, backup: &Path) -> Result<(), ServiceError> {
        let back = self.sibling(".ahab-restore.new");
        std::fs::copy(backup, &back)
            .map_err(|error| failed("cannot restore the old binary", error))?;
        std::fs::rename(&back, &self.exe)
            .map_err(|error| failed("cannot restore the old binary", error))
    }

    /// A file next to the running binary, so moving it there is a rename.
    fn sibling(&self, name: &str) -> PathBuf {
        self.exe
            .parent()
            .map_or_else(|| PathBuf::from(name), |dir| dir.join(name))
    }

    /// Notes where the update is, for the web app (`update.json`).
    pub fn note(&self, state: InstallStateDto, to: &str, message: Option<String>) {
        self.write_status(&InstallDto {
            state,
            from: env!("CARGO_PKG_VERSION").to_owned(),
            to: to.to_owned(),
            message,
            downloaded: None,
            total: None,
            at: time::OffsetDateTime::now_utc(),
        });
    }

    /// Notes how far the download of `to` is.
    fn note_progress(&self, to: &str, downloaded: u64, total: Option<u64>) {
        self.write_status(&InstallDto {
            state: InstallStateDto::Downloading,
            from: env!("CARGO_PKG_VERSION").to_owned(),
            to: to.to_owned(),
            message: None,
            downloaded: Some(downloaded),
            total,
            at: time::OffsetDateTime::now_utc(),
        });
    }

    fn write_status(&self, status: &InstallDto) {
        if let Ok(text) = serde_json::to_vec_pretty(status) {
            let _ = std::fs::create_dir_all(&self.data_dir);
            // Written whole, then renamed: a reader never sees half of it.
            let partial = self.data_dir.join(format!("{STATUS_FILE}.partial"));
            if std::fs::write(&partial, text).is_ok() {
                let _ = std::fs::rename(&partial, self.data_dir.join(STATUS_FILE));
            }
        }
    }
}

fn not_a_release() -> ServiceError {
    ServiceError::NotFound {
        code: "release_not_found",
        message: "No such release archive.".to_owned(),
    }
}

/// `bytes`' SHA-256, in hex.
fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::new(), |mut hex, byte| {
            hex.push_str(&format!("{byte:02x}"));
            hex
        })
}

/// Where the last update is told, in the data folder.
pub const STATUS_FILE: &str = "update.json";

/// The last update noted in `data_dir`, if any.
pub fn last_install(data_dir: &Path) -> Option<InstallDto> {
    let text = std::fs::read(data_dir.join(STATUS_FILE)).ok()?;
    serde_json::from_slice(&text).ok()
}

/// Writes the `ahab` binary inside a release archive to `target`,
/// executable.
fn unpack(archive: &[u8], target: &Path) -> Result<(), ServiceError> {
    let mut entries = tar::Archive::new(flate2::read::GzDecoder::new(archive));
    for entry in entries
        .entries()
        .map_err(|error| failed("unreadable archive", error))?
    {
        let mut entry = entry.map_err(|error| failed("unreadable archive", error))?;
        let path = entry
            .path()
            .map_err(|error| failed("unreadable archive", error))?;
        if path.file_name().and_then(|name| name.to_str()) != Some("ahab")
            || path.components().count() != 1
        {
            continue;
        }
        let mut binary = Vec::new();
        entry
            .read_to_end(&mut binary)
            .map_err(|error| failed("unreadable archive", error))?;
        std::fs::write(target, binary)
            .map_err(|error| failed("cannot write the new binary", error))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(target, std::fs::Permissions::from_mode(0o755))
                .map_err(|error| failed("cannot make the new binary runnable", error))?;
        }
        return Ok(());
    }
    Err(failed("unreadable archive", "it holds no ahab binary"))
}

/// What `<binary> --version` says: `ahab 0.1.0` gives `0.1.0`.
async fn binary_version(binary: &Path) -> Result<String, ServiceError> {
    let output = tokio::process::Command::new(binary)
        .arg("--version")
        .output()
        .await
        .map_err(|error| failed("the new binary does not start", error))?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.split_whitespace()
        .nth(1)
        .map(str::to_owned)
        .filter(|_| output.status.success())
        .ok_or_else(|| failed("the new binary does not start", text.trim()))
}

/// How long an update may claim to run before another may start.
const RUNNING_AT_MOST: time::Duration = time::Duration::minutes(15);

/// Updating Ahab from the web app: the server starts `ahab update` outside
/// itself (a transient systemd unit), since restarting the server's own
/// unit ends everything in it.
#[derive(Default)]
pub struct InstallService {
    data_dir: std::sync::OnceLock<PathBuf>,
    /// Where releases are listed, and whether pre-releases count; none
    /// while checking for releases is off.
    releases: std::sync::OnceLock<(String, bool)>,
    /// The releases list as last read, and when (for a few minutes).
    listed: tokio::sync::Mutex<Option<(std::time::Instant, serde_json::Value)>>,
    /// One archive download at a time.
    downloading: tokio::sync::Mutex<()>,
}

/// How long a releases list is used before it is read again.
const LIST_FRESH: Duration = Duration::from_mins(10);

impl InstallService {
    /// Where the status file is: the server's data folder.
    pub fn configure(&self, data_dir: PathBuf) {
        let _ = self.data_dir.set(data_dir);
    }

    /// The server's data folder, once known.
    pub fn data_dir(&self) -> Option<&Path> {
        self.data_dir.get().map(PathBuf::as_path)
    }

    /// Where releases are listed (`[update] url`), for machines' updates.
    pub fn use_releases(&self, url: String, prereleases: bool) {
        let _ = self.releases.set((url, prereleases));
    }

    async fn releases(&self) -> Result<serde_json::Value, ServiceError> {
        let (url, _) = self.releases.get().ok_or_else(|| ServiceError::Conflict {
            code: "update_check_off",
            message: "This server does not check for releases (`[update] check`).".to_owned(),
        })?;
        let mut listed = self.listed.lock().await;
        if let Some((at, list)) = listed.as_ref()
            && at.elapsed() < LIST_FRESH
        {
            return Ok(list.clone());
        }
        let list: serde_json::Value = reqwest::Client::new()
            .get(url)
            .header("User-Agent", format!("Ahab/{}", env!("CARGO_PKG_VERSION")))
            .header("Accept", "application/vnd.github+json")
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| failed("cannot ask for releases", error))?
            .json()
            .await
            .map_err(|error| failed("unreadable releases", error))?;
        *listed = Some((std::time::Instant::now(), list.clone()));
        Ok(list)
    }

    /// Whether the server's `[update] channel` counts pre-releases.
    pub fn prereleases(&self) -> bool {
        self.releases.get().is_some_and(|(_, pre)| *pre)
    }

    /// The newest release with an archive for a computer with `os` and
    /// `arch`, whatever it runs now; pre-releases only with `prereleases`.
    pub async fn newest_for(
        &self,
        os: &str,
        arch: &str,
        prereleases: bool,
    ) -> Result<Option<Offer>, ServiceError> {
        Ok(model::newest_offer(
            &self.releases().await?,
            &semver::Version::new(0, 0, 0),
            prereleases,
            &model::archive_name_for(os, arch),
        ))
    }

    /// Release `version`'s archive `name`, downloaded once, checked against
    /// its SHA-256 and kept in `<data dir>/updates/archives/`: its path and
    /// SHA-256. Machines download it from here.
    pub async fn archive(
        &self,
        version: &str,
        name: &str,
    ) -> Result<(PathBuf, String), ServiceError> {
        self.archive_with_progress(version, name, &|_, _| {}).await
    }

    /// [`Self::archive`], telling `progress` how far its download is.
    pub async fn archive_with_progress(
        &self,
        version: &str,
        name: &str,
        progress: &(dyn Fn(u64, Option<u64>) + Sync),
    ) -> Result<(PathBuf, String), ServiceError> {
        let version = semver::Version::parse(version).map_err(|_| not_a_release())?;
        if !(name.starts_with("ahab-") && name.ends_with(".tar.gz"))
            || name.contains('/')
            || name.contains("..")
        {
            return Err(not_a_release());
        }
        let data_dir = self.data_dir.get().ok_or_else(not_a_release)?;
        let folder = data_dir
            .join("updates")
            .join("archives")
            .join(version.to_string());
        let path = folder.join(name);
        let sum = folder.join(format!("{name}.sha256"));
        let _one = self.downloading.lock().await;
        if let (true, Ok(text)) = (path.is_file(), std::fs::read_to_string(&sum))
            && let Some(hex) = model::checksum_of(&text)
        {
            return Ok((path, hex));
        }
        let releases = self.releases().await?;
        let release = releases
            .as_array()
            .into_iter()
            .flatten()
            .find(|release| {
                release["tag_name"]
                    .as_str()
                    .map(|tag| tag.trim_start_matches('v'))
                    == Some(version.to_string().as_str())
            })
            .ok_or_else(not_a_release)?;
        let url = |asset: &str| {
            release["assets"]
                .as_array()
                .into_iter()
                .flatten()
                .find_map(|item| {
                    (item["name"] == asset)
                        .then(|| item["browser_download_url"].as_str().map(str::to_owned))
                        .flatten()
                })
        };
        let (Some(archive_url), Some(sum_url)) = (url(name), url(&format!("{name}.sha256"))) else {
            return Err(not_a_release());
        };
        let updater = Updater::new(String::new(), false, PathBuf::new(), data_dir.clone());
        let expected = model::checksum_of(
            &updater
                .get(&sum_url)
                .await?
                .text()
                .await
                .map_err(|error| failed("unreadable checksum", error))?,
        )
        .ok_or_else(|| failed("unreadable checksum", &sum_url))?;
        let bytes = read_body(updater.get(&archive_url).await?, progress).await?;
        let actual = hex(&bytes);
        if actual != expected {
            return Err(ServiceError::Conflict {
                code: "checksum_mismatch",
                message: format!(
                    "The download does not match its SHA-256 ({actual}, not {expected}); \
                     nothing was installed."
                ),
            });
        }
        std::fs::create_dir_all(&folder)
            .map_err(|error| failed("cannot keep the archive", error))?;
        let partial = folder.join(format!("{name}.partial"));
        std::fs::write(&partial, &bytes)
            .map_err(|error| failed("cannot keep the archive", error))?;
        std::fs::rename(&partial, &path)
            .map_err(|error| failed("cannot keep the archive", error))?;
        std::fs::write(&sum, format!("{expected}  {name}\n"))
            .map_err(|error| failed("cannot keep the archive", error))?;
        Ok((path, expected))
    }

    pub fn status(&self) -> crate::modules::platform::release::api::InstallStatusDto {
        let (can_install, reason) = match own_unit() {
            Some(_) if self.data_dir.get().is_some() => (true, None),
            _ => (
                false,
                Some(
                    "Ahab runs outside a systemd user service here; run `ahab update` where it \
                     runs."
                        .to_owned(),
                ),
            ),
        };
        crate::modules::platform::release::api::InstallStatusDto {
            can_install,
            reason,
            last: self.data_dir.get().and_then(|dir| last_install(dir)),
        }
    }

    /// Starts `ahab update --yes` in a unit of its own, which restarts this
    /// server's unit once the new binary is in place; pre-releases count
    /// as `prereleases` says, else as `[update] channel` does.
    pub fn start(
        &self,
        prereleases: Option<bool>,
    ) -> Result<crate::modules::platform::release::api::InstallStartedDto, ServiceError> {
        let unmanaged = || ServiceError::Conflict {
            code: "update_unmanaged",
            message:
                "Ahab runs outside a systemd user service here; run `ahab update` where it runs."
                    .to_owned(),
        };
        let data_dir = self.data_dir.get().ok_or_else(unmanaged)?;
        let service = own_unit().ok_or_else(unmanaged)?;
        if let Some(last) = last_install(data_dir)
            && matches!(
                last.state,
                InstallStateDto::Downloading
                    | InstallStateDto::Installing
                    | InstallStateDto::Restarting
            )
            && time::OffsetDateTime::now_utc() - last.at < RUNNING_AT_MOST
        {
            return Err(ServiceError::Conflict {
                code: "update_running",
                message: format!("Ahab is being updated to {} already.", last.to),
            });
        }
        let mut args = vec!["--restart-unit", service.as_str()];
        match prereleases {
            Some(true) => args.extend(["--channel", "pre"]),
            Some(false) => args.extend(["--channel", "stable"]),
            None => {}
        }
        let unit = spawn_update(&args, &[])?;
        Ok(crate::modules::platform::release::api::InstallStartedDto { unit })
    }
}

/// Starts `ahab update --yes <args>` as a transient systemd user unit with
/// this process's `AHAB_*` settings and `env`; the unit's name. Restarting
/// the unit Ahab runs in ends everything in it, so the update runs beside it.
pub fn spawn_update(args: &[&str], env: &[(&str, &str)]) -> Result<String, ServiceError> {
    let exe =
        std::env::current_exe().map_err(|error| failed("cannot find the ahab binary", error))?;
    let unit = format!(
        "ahab-update-{}",
        time::OffsetDateTime::now_utc().unix_timestamp()
    );
    let mut command = std::process::Command::new("systemd-run");
    command.args(["--user", "--collect", "--quiet", &format!("--unit={unit}")]);
    // The updater reads the same settings: what the environment sets.
    for (name, value) in std::env::vars() {
        if name.starts_with("AHAB_") || name == "RUST_LOG" {
            command.arg(format!("--setenv={name}={value}"));
        }
    }
    for (name, value) in env {
        command.arg(format!("--setenv={name}={value}"));
    }
    command.arg(&exe).args(["update", "--yes"]).args(args);
    let ran = command
        .output()
        .map_err(|error| failed("cannot start the update", error))?;
    if !ran.status.success() {
        return Err(failed(
            "cannot start the update",
            String::from_utf8_lossy(&ran.stderr).trim(),
        ));
    }
    Ok(unit)
}

/// The systemd user unit this process runs in (`ahab.service`), from its
/// cgroup; none outside systemd or on other systems.
pub fn own_unit() -> Option<String> {
    let cgroup = std::fs::read_to_string("/proc/self/cgroup").ok()?;
    let path = cgroup.lines().find_map(|line| line.strip_prefix("0::"))?;
    if !path.contains("/user@") {
        return None;
    }
    path.rsplit('/')
        .find(|part| part.ends_with(".service") && !part.starts_with("user@"))
        .map(str::to_owned)
}

/// Where a daemon notes the version it last connected to its server with.
pub const CONNECTED_FILE: &str = "daemon-connected.json";

/// Notes that this daemon connected to its server now, as this version: an
/// update of a machine waits for it (a machine has no server of its own to
/// ask).
pub fn note_connected(data_dir: &Path) {
    let note = serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "at": time::OffsetDateTime::now_utc().unix_timestamp(),
    });
    let _ = std::fs::write(data_dir.join(CONNECTED_FILE), note.to_string());
}

/// The version this machine's daemon last connected with, and when (Unix
/// seconds).
pub fn last_connected(data_dir: &Path) -> Option<(String, i64)> {
    let note: serde_json::Value =
        serde_json::from_slice(&std::fs::read(data_dir.join(CONNECTED_FILE)).ok()?).ok()?;
    Some((note["version"].as_str()?.to_owned(), note["at"].as_i64()?))
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    /// A release archive whose `ahab` says it is `version`.
    fn archive(version: &str) -> Vec<u8> {
        let script = format!("#!/bin/sh\necho \"ahab {version}\"\n");
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        let mut header = tar::Header::new_gnu();
        header.set_size(script.len() as u64);
        header.set_mode(0o755);
        header.set_cksum();
        builder
            .append_data(&mut header, "ahab", script.as_bytes())
            .unwrap();
        builder.into_inner().unwrap().finish().unwrap()
    }

    fn hex(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .fold(String::new(), |mut hex, byte| {
                hex.push_str(&format!("{byte:02x}"));
                hex
            })
    }

    /// Serves a release `tag` with `body` as this computer's archive and
    /// `checksum` as its SHA-256; the releases list's URL.
    async fn releases(tag: &str, body: Vec<u8>, checksum: String) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let name = model::archive_name();
        let list = serde_json::json!([{
            "tag_name": tag,
            "html_url": format!("{base}/page"),
            "assets": [
                { "name": name, "browser_download_url": format!("{base}/archive") },
                { "name": format!("{name}.sha256"), "browser_download_url": format!("{base}/checksum") },
            ],
        }]);
        let app = axum::Router::new()
            .route(
                "/releases",
                axum::routing::get(move || async move { axum::Json(list) }),
            )
            .route("/archive", axum::routing::get(move || async move { body }))
            .route(
                "/checksum",
                axum::routing::get(move || async move { format!("{checksum}  {name}\n") }),
            );
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("{base}/releases")
    }

    /// An updater for a fake running binary (`old`) in a temporary folder.
    fn updater(url: String) -> (tempfile::TempDir, Updater, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("bin").join("ahab");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::File::create(&exe)
            .unwrap()
            .write_all(b"old")
            .unwrap();
        let updater = Updater::new(url, false, exe.clone(), dir.path().join("data"));
        (dir, updater, exe)
    }

    #[tokio::test]
    async fn installs_a_checked_release_and_can_put_the_old_one_back() {
        let body = archive("9.9.9");
        let url = releases("v9.9.9", body.clone(), hex(&body)).await;
        let (_dir, updater, exe) = updater(url);

        let offer = updater.offer().await.unwrap().unwrap();
        assert_eq!(offer.version.to_string(), "9.9.9");
        let staged = updater.stage(&offer).await.unwrap();
        // Nothing that runs changed yet.
        assert_eq!(std::fs::read(&exe).unwrap(), b"old");
        assert_eq!(staged.parent(), exe.parent());

        let backup = updater.swap(&staged).unwrap();
        assert_eq!(binary_version(&exe).await.unwrap(), "9.9.9");
        assert_eq!(std::fs::read(&backup).unwrap(), b"old");
        assert!(!staged.exists());

        updater.restore(&backup).unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"old");

        updater.note(InstallStateDto::Done, "9.9.9", None);
        let noted = last_install(&updater.data_dir).unwrap();
        assert_eq!(
            (noted.state, noted.to.as_str()),
            (InstallStateDto::Done, "9.9.9")
        );
    }

    #[tokio::test]
    async fn refuses_a_download_that_does_not_match_its_checksum() {
        let url = releases("v9.9.9", archive("9.9.9"), "0".repeat(64)).await;
        let (_dir, updater, exe) = updater(url);
        let offer = updater.offer().await.unwrap().unwrap();
        let error = updater.stage(&offer).await.unwrap_err();
        assert!(
            matches!(
                error,
                ServiceError::Conflict {
                    code: "checksum_mismatch",
                    ..
                }
            ),
            "{error}"
        );
        assert_eq!(std::fs::read(&exe).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(exe.parent().unwrap()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn refuses_a_binary_that_is_not_the_offered_version() {
        let body = archive("1.2.3");
        let url = releases("v9.9.9", body.clone(), hex(&body)).await;
        let (_dir, updater, exe) = updater(url);
        let offer = updater.offer().await.unwrap().unwrap();
        assert!(updater.stage(&offer).await.is_err());
        assert_eq!(std::fs::read(&exe).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(exe.parent().unwrap()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn offers_nothing_when_this_is_the_newest() {
        let body = archive("0.0.1");
        let url = releases("v0.0.1", body.clone(), hex(&body)).await;
        let (_dir, updater, _exe) = updater(url);
        assert!(updater.offer().await.unwrap().is_none());
    }
}
