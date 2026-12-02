# JSON-схемы ответов LLM

Модель обязана отвечать **только одним JSON-объектом** (без markdown-ограждений и текста вокруг). Каждый ответ проходит валидацию по схеме (`src/pipeline/llm.ts`). При ошибке схемы запрос повторяется с текстом ошибки; после двух неудач (итого 3 попытки) запись получает статус `manual_review` — свободный текст модели никогда не считается успешным результатом (раздел 13 ТЗ).

## 1. Перевод значимого фрагмента — `TRANSLATION_SCHEMA`

```json
{
  "literal_translation": "дословный перевод на русский",
  "normalized_meaning": "нормализованный смысл фрагмента",
  "translation_confidence": 0.85,
  "ambiguous_terms": ["流水 — оборот/выручка"]
}
```

| Поле | Тип | Обязательно | Правила |
|---|---|---|---|
| `literal_translation` | string (≥2 симв.) | да | Дословно, без маркетинговых оценок |
| `normalized_meaning` | string (≥2 симв.) | да | Смысл своими словами; приблизительность помечается в тексте |
| `translation_confidence` | number 0–1 | нет | Уверенность переводчика |
| `ambiguous_terms` | string[] | нет | Неоднозначные термины с пояснением |

Требования к переводу (раздел 5.4 ТЗ): китайский оригинал не удаляется; числа, валюты (¥, 元, RMB) и единицы сохраняются; различаются 流水/收入/利润/月入, 用户/付费用户, 日活/月活/曝光.

## 2. Структурированный анализ продукта — `ANALYSIS_SCHEMA`

```json
{
  "product_name": "图速 — пакетная обработка изображений",
  "product_name_original": "图速批量处理",
  "category": "AI-инструменты",
  "target_users": ["дизайнеры", "маркетплейсы"],
  "problem": "Пользователи вручную обрабатывают изображения по одному",
  "solution": "Пакетная обработка десятков тысяч файлов в браузере",
  "core_mechanic": "drag-and-drop очередь с пресетами",
  "features": [
    { "original": "批量压缩", "ru": "Пакетное сжатие", "type": "core" }
  ],
  "pricing": [
    { "plan": "Pro", "price": "29", "currency": "¥", "period": "мес", "notes": "" }
  ],
  "monetization_model": "subscription",
  "claimed_metrics": [
    { "text_original": "月入十万", "text_ru": "заявленный доход 100k/мес — заявление автора" }
  ],
  "user_complaints": ["нет экспорта в WebP"],
  "requested_features": ["массовое удаление водяных знаков"],
  "distribution_channels": ["WeChat-арт"],
  "open_source": false,
  "license": "unknown",
  "adaptation_opportunities": ["Добавить пресеты маркетплейсов"],
  "legal_risks": ["дизайн может быть защищён"],
  "uncertainties": ["цены не подтверждены скриншотом"],
  "confidence": 0.7,
  "adaptation_est_days": 5
}
```

| Поле | Тип | Обязательно | Назначение |
|---|---|---|---|
| `product_name` | string | нет | Название на русском |
| `product_name_original` | string | **да** | Китайский оригинал (не переводить) |
| `category` | string ≥2 | **да** | Категория |
| `target_users` | string[] | нет | Целевая аудитория |
| `problem` | string ≥2 | **да** | Проблема, которую решает продукт |
| `solution` | string ≥2 | **да** | Решение |
| `core_mechanic` | string | нет | Ключевая продуктовая механика |
| `features` | object[] ≥1 | **да** | `{original, ru, type}` — оригинал сохраняется |
| `pricing` | object[] | нет | `{plan, price, currency, period, notes}` |
| `monetization_model` | string | нет | Модель монетизации |
| `claimed_metrics` | object[] | нет | `{text_original, text_ru}` — заявления автора, не факты |
| `user_complaints` | string[] | нет | Жалобы пользователей |
| `requested_features` | string[] | нет | Запрошенные функции |
| `distribution_channels` | string[] | нет | Каналы дистрибуции |
| `open_source` | boolean | нет | Признак open source |
| `license` | string | нет | Лицензия (`unknown`, если не ясно) |
| `adaptation_opportunities` | string[] | нет | Возможные доработки |
| `legal_risks` | string[] | нет | Юридические риски |
| `uncertainties` | string[] | нет | Неопределённости (не скрывать, раздел 18 ТЗ) |
| `confidence` | number 0–1 | нет | Достоверность карточки целиком |
| `adaptation_est_days` | number 0–400 | нет | Оценка трудозатрат, дней |

## 3. Правила модели (system-промпт)

Инжектируется в каждый запрос (`MODEL_RULES_RU`):

- не выдумывать метрики и числа;
- заявленный автором доход — в `claimed_metrics`, не в факт;
- не удалять китайский оригинал; сохранять числа, валюты и единицы;
- различать 流水/收入/利润/月入/用户/付费用户/日活/月活/曝光;
- не смешивать несколько продуктов в один ответ;
- не считать идею юридически свободной — риски в `legal_risks`;
- при нехватке данных — заполнить `uncertainties` и снизить `confidence`;
- отвечать только одним JSON на русском.

## 4. Сопоставление с проектами

`matchProductToProjects` работает детерминированно по токенам аудиторий/функций (тип: `same_audience` \| `feature_add` \| `competitor` \| `none`), каждая рекомендация хранит текстовое обоснование (`matches.reason`). LLM для сопоставления на MVP не требуется; на этапе 5 можно заменить/дополнить векторным поиском (раздел 8 ТЗ).

## 5. Куда результат попадает

- перевод → таблица `translations` (original, literal_translation, normalized_meaning, translation_confidence, ambiguous_terms_json);
- анализ → таблицы `products`, `product_features`, `evidence` (через claimed_metrics), лицензия — отдельным полем `products.license`;
- при `LLM_PROVIDER=none` или ошибке API → карточка создаётся эвристически и помечается `manual_review`.
