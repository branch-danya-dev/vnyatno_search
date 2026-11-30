// Browser contract fixture. Real HTTP and PostgreSQL are exercised by the Compose job.
export const loginFixture = {
  verified: true,
  access_token: "s".repeat(43),
  expires_in: 3600,
  participant: {
    telegram_id: 42,
    first_name: "Тестовый",
    last_name: "Участник",
    username: "test_account",
    photo_url: null,
    language_code: "ru",
  },
};
