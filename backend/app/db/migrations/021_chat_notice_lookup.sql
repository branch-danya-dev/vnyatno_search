CREATE INDEX notification_chat_room ON notifications(owner_id, target, created_at DESC)
    WHERE kind='chat_message';
