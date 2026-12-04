require('dotenv').config();
const app = require('./src/app');
const connectDB = require('./src/config/database');
const logger = require('./src/utils/logger');
const cron = require('node-cron');
const notificationService = require('./src/services/notificationService');
const emailService = require('./src/services/emailService');
const { completeDuePrograms } = require('./src/utils/programLifecycle');

connectDB();
emailService.logConfig();

cron.schedule('0 8 * * *', async () => {
  logger.info('Running daily deadline reminders...');
  await notificationService.sendDeadlineReminders();
});

cron.schedule('0 */6 * * *', async () => {
  logger.info('Running compliance check...');
  await notificationService.checkComplianceAlerts();
});

/*
 * Programmes whose implementation day is over complete themselves (December 2026 panel round).
 * Just after midnight in the Philippines, whatever zone the server runs in, and once at start-up.
 * The programme lists and dashboard also sweep before answering, so nothing waits for this.
 */
cron.schedule('5 0 * * *', () => completeDuePrograms(), { timezone: 'Asia/Manila' });
setTimeout(() => completeDuePrograms(), 15000);

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  logger.info(`SKIMS API running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});

process.on('unhandledRejection', (err) => {
  logger.error(`Unhandled Rejection: ${err.message}`);
  server.close(() => process.exit(1));
});

module.exports = app;
