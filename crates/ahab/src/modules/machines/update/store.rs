//! Storing each machine's release channel. The service sees only
//! [`ChannelRepository`].

use std::collections::HashMap;

use async_trait::async_trait;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::machines::update::model::Channel;
use crate::shared::database::{Db, RowExt};
use crate::shared::error::RepoError;
use crate::shared::time::to_unix_micros;

#[async_trait]
pub trait ChannelRepository: Send + Sync {
    /// The channel of every machine that chose one.
    async fn all(&self) -> Result<HashMap<Uuid, Channel>, RepoError>;
    /// Sets `machine`'s channel; none follows the server's.
    async fn set(
        &self,
        machine: Uuid,
        channel: Option<Channel>,
        at: OffsetDateTime,
    ) -> Result<(), RepoError>;
}

pub struct DbChannelRepository {
    db: Db,
}

impl DbChannelRepository {
    pub fn new(db: Db) -> Self {
        Self { db }
    }
}

#[async_trait]
impl ChannelRepository for DbChannelRepository {
    async fn all(&self) -> Result<HashMap<Uuid, Channel>, RepoError> {
        let rows = sqlx::query("SELECT machine_id, channel FROM machine_update_channels")
            .fetch_all(&self.db)
            .await?;
        let mut channels = HashMap::new();
        for row in &rows {
            // A channel a newer Ahab wrote and this one does not know
            // follows the server's.
            if let Some(channel) = Channel::parse(&row.value::<String>("channel")?) {
                channels.insert(row.uuid("machine_id")?, channel);
            }
        }
        Ok(channels)
    }

    async fn set(
        &self,
        machine: Uuid,
        channel: Option<Channel>,
        at: OffsetDateTime,
    ) -> Result<(), RepoError> {
        let mut tx = self.db.begin().await?;
        sqlx::query("DELETE FROM machine_update_channels WHERE machine_id = $1")
            .bind(machine.to_string())
            .execute(&mut *tx)
            .await?;
        if let Some(channel) = channel {
            sqlx::query(
                "INSERT INTO machine_update_channels (machine_id, channel, updated_at) \
                 VALUES ($1, $2, $3)",
            )
            .bind(machine.to_string())
            .bind(channel.as_str())
            .bind(to_unix_micros(at))
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
