// Browser contract fixture. Real HTTP and PostgreSQL are exercised by the Compose job.
export const loginFixture = {
  verified: true,
  account_id: "1",
  access_token: "s".repeat(43),
  expires_in: 3600,
  participant: { display_name: "Тестовый участник" },
};
