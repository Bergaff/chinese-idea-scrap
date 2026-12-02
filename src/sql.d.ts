// SQL-файлы импортируются как текст (wrangler-правило Text для db/*.sql).
declare module "*.sql" {
  const content: string;
  export default content;
}
