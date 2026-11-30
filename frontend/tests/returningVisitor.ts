// Regression scenarios begin after the welcome decision; Telegram still verifies every load.
export const returningVisitor = {
  cookies: [],
  origins: [
    {
      origin: "http://127.0.0.1:4173",
      localStorage: [
        { name: "vnyatno.welcome.telegram.v1", value: "1" },
        { name: "vnyatno.welcome.preview.v1", value: "1" },
      ],
    },
  ],
};
