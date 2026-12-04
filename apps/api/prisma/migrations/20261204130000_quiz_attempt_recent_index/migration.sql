-- CreateIndex
-- Speeds up the dashboard's "newest quiz attempts for this user" query. Additive and safe to apply with the app running.
CREATE INDEX `QuizAttempt_userId_createdAt_idx` ON `QuizAttempt`(`userId`, `createdAt` DESC);
