console.warn('seedData.js now delegates to the isolated, additive acceptance seed.');
require('./seedAcceptanceData').run().catch(error => {
  console.error(`Acceptance seed failed: ${error.message}`);
  process.exitCode = 1;
});
