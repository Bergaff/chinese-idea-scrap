-- Сброс тестовых данных: удалить все таблицы (миграции пересоздадут схему).
PRAGMA foreign_keys = OFF;
DROP TABLE IF EXISTS d1_migrations;
DROP TABLE IF EXISTS matches;
DROP TABLE IF EXISTS scores;
DROP TABLE IF EXISTS evidence;
DROP TABLE IF EXISTS product_features;
DROP TABLE IF EXISTS translations;
DROP TABLE IF EXISTS product_sources;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS raw_items;
DROP TABLE IF EXISTS user_projects;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS error_log;
DROP TABLE IF EXISTS weekly_reports;
DROP TABLE IF EXISTS monthly_reports;
DROP TABLE IF EXISTS sources;
DROP TABLE IF EXISTS settings;
PRAGMA foreign_keys = ON;
