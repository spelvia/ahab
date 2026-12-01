use axum::http::StatusCode;
use serde_json::json;

use crate::support::TestApp;

#[tokio::test]
async fn answers_with_its_version() {
    let app = TestApp::start().await;

    let response = app.get("/api/v1/health").await;

    assert_eq!(response.status, StatusCode::OK);
    assert_eq!(
        response.body,
        json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION") })
    );
}

#[tokio::test]
async fn tells_the_release_notes_of_this_version_and_older_ones() {
    let app = TestApp::start().await;

    let response = app.get("/api/v1/releases").await;

    assert_eq!(response.status, StatusCode::OK);
    let items = response.body["items"].as_array().unwrap();
    assert_eq!(items[0]["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(items[0]["current"], true);
    assert!(items.iter().skip(1).all(|item| item["current"] == false));
    assert!(items.iter().any(|item| item["version"] == "0.1.0-rc.1"));
}
