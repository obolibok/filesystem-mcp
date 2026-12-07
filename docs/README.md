# Работа над filesystem-mcp

Это точка входа для планирования, реализации и ревью проекта Schwarzbeck.
Контекст, нужный новому чату, хранится здесь и в карточке задачи; читать прошлую
переписку или искать файлы в чужом checkout не требуется.

**Новый архитектор:** [handover 29.10.2026](project/architect-handover-2026-10-29.md).

## Новый чат

| Роль         | Что прочитать                                                                      | Что вести                                            |
| ------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Планирование | [Brief](project/brief.md), [доска](project/status.md), итоги задач                 | Приоритеты, границы, решения и приёмку               |
| Реализация   | `AGENTS.md`, brief, назначенную карточку, [workflow](development/parallel-work.md) | Код, проверки и work record своей задачи             |
| Ревью        | Карточку задачи, её diff, доказательства проверок                                  | Замечания по acceptance и рекомендации по интеграции |

**Текущие задачи и следующий шаг:** [центральная доска](project/status.md).
Карточки в `docs/tasks/` содержат scope, acceptance и контекст для coding-чата.

## Карта

- [Brief](project/brief.md): зачем проект, что решено, что ещё проверить.
- [Доска](project/status.md): единый статус интеграции и следующий шаг.
- [Параллельная работа](development/parallel-work.md): worktrees, владение файлами,
  handoff и приёмка.
- [Windows](development/windows.md): воспроизводимая установка и локальная проверка.
- [Переносимый Windows-комплект](development/windows-portable.md): папка для VM,
  операторская инструкция, roots, tunnel/plugin и сроки хранения.
- [Originals delivery](testing/originals-delivery.md): проверенный локальный стенд,
  доказательства и ограничения; [tool delivery](testing/tool-originals-delivery.md) —
  фактически проверенный маршрут `get_file` в ChatGPT; [002-live](tasks/002-live-windows-chatgpt.md) —
  исторический отрицательный опыт с `resources/read`.
- [Snapshot benchmark](testing/snapshot-benchmark-2026-09-20.md): 3 млн metadata
  records и отдельный настоящий walk; [live protocol](testing/snapshot-live.md) —
  пошаговая целевая проверка manifest/ZIP в ChatGPT;
  [live results](testing/003-live-2026-09-20.md) — результаты smoke/main/upper;
  [интеграция 003](testing/003-integration-2026-09-20.md) — Windows fixes и финальный CI.
- [006 shared snapshot live protocol](testing/006-shared-snapshot-live.md): следующий
  опыт с двумя ChatGPT-чатами и проверкой непрерывного процесса туннеля после review.
- [Bundle local](testing/bundle-local-2026-09-20.md): stdio MCP, independent
  ZIP/XLS verifier, multipart volume и Windows 8.3; [live protocol](testing/bundle-live.md) —
  пошаговая целевая проверка после code review;
  [live results](testing/004-live-2026-09-21.md) — ZIP/XLS и multipart в ChatGPT;
  [интеграция 004](testing/004-integration-2026-09-21.md) — независимая приёмка и CI.
- [Исправления review 004](testing/004-fixes-2026-09-21.md): R1–R8 regressions,
  повторные harness/volume/8.3 evidence и ограничения перед повторным review.
- [Исправления повторного review 004](testing/004-fixes-r2-2026-09-21.md): явное
  владение compression chain, quota-safe partial ZIP и проверки перед review R3.
- [Code review 006](testing/006-review-2026-09-24.md): независимая проверка общего reuse снимков;
  [живой опыт 006](testing/006-live-2026-09-24.md) — протокол и результаты двух ChatGPT-чатов;
  [интеграция 006](testing/006-integration-2026-09-24.md) — CI и обновлённая переносимая поставка.
- [Интеграция 007+008](testing/008-integration-2026-09-25.md): устойчивость обхода
  и Windows metadata, code review/CI; [большой live и restart](testing/008-live-2026-09-25.md) —
  приёмка результатов и повторной выдачи manifest после перезапуска;
  [поставка 008](testing/008-portable-2026-09-25.md).
- [Интеграция 011+012 и portable-сборка](testing/011-012-integration-2026-10-11.md):
  bounded search, исследование памяти, CI и проверка комплекта;
  [памятка живого опыта](../scripts/windows-portable/template/TEST-011-012.md).
- [Интеграция 013 и новая portable-сборка](testing/013-integration-2026-10-26.md):
  host/volume provenance, CI, проверка поставки и контрольная сумма;
  [памятка проверки](../scripts/windows-portable/template/TEST-013.md);
  [пользовательский smoke/restart PASS](testing/013-live-2026-10-26.md).
- [SHA-256 файлов и деревьев](reference/content-hashing.md): контракты, JSONL, канонический digest и лимиты.
- [Архитектура, форматы и лимиты](reference/architecture.md): карта владельцев кода
  и текущие возможности и ограничения.
- [Формат tree-depth-v1 и исходный эксперимент 014](testing/014-snapshot-tree.md): tree-depth-v1,
  совместимость, independent readback и synthetic A/B raw/ZIP/time/memory.
- [Сборка 014](testing/014-integration-2026-10-28.md): review/CI, portable,
  контрольная сумма ZIP и инструкция A/B на настоящем хранилище.
- [Свежий стенд 014 на три корня](testing/014-independent-2026-10-28.md): отдельный
  scratch, параметры запуска и измерения для завтрашнего опыта.
- [Большой live R2 (015)](testing/015-live-r2-2026-10-29.md): генерация,
  доставка/распаковка/поиск и обнаруженный closed-ZIP cap.
- [Независимый live-прогон 014 на трёх корнях (29.10)](testing/014-independent-live-2026-10-29.md):
  A/B, multipart и локальная обработка.
- [ChatGPT A/B stable/tree (29.10)](testing/014-chatgpt-ab-2026-10-29.md): результаты
  обработки дерева в SWB RAG, materialization и ограничения измерений.
- [Локальная обработка R2 (015)](testing/015-local-r2-2026-10-29.md): распаковка,
  checksum, parity, поиск и построение индекса.
- [016: tree по умолчанию](tasks/016-tree-default.md): переключение стандартного
  snapshot на tree-depth-v1 с явным stable-режимом;
  [операторская проверка](../scripts/windows-portable/template/TEST-016.md),
  [интеграция и portable-комплект](testing/016-integration-2026-10-29.md).
- [Portable с исправлениями 017–019 (30.10)](testing/017-019-portable-2026-10-30.md):
  принятый main, Verify 24/24, production audit, ZIP parity и контрольная сумма;
  пользовательский smoke ожидается.
- [020: optional runtime key и portable от 06.11](tasks/020-portable-runtime-key.md):
  config/prompt fallback, Verify 35/35, Windows/Ubuntu CI, комплект и SHA-256.
- [021: диагностика provenance и portable от 06.11](tasks/021-provenance-diagnostics.md):
  warnings metadata query/preflight, Verify 36/36, CI, комплект и SHA-256;
  запуск helper сохранён, причина срабатывания Avast требует проверки на целевой машине.
- [022: единый portable для stdio и HTTP](tasks/022-universal-portable.md):
  transport в config.json, общие roots/scratch/limits, отдельный HTTP key,
  запуск через Start.ps1, Verify 51/51 и комплект от 11.11 с SHA-256.
- [005: предметный опыт на копии архива](tasks/005-controlled-domain-study.md):
  пять вопросов руководства, получение и анализ originals в ChatGPT, отчёты DE/RU,
  ограничения свежести и основа для сравнения с локальной моделью.
- [Baseline от 19 сентября](testing/baseline-2026-09-19.md): проверенные наблюдения,
  отделённые от планируемых исправлений.
- [Шаблон задачи](tasks/TEMPLATE.md): минимальный контракт для следующего чата.
- [README](../README.md): upstream usage и configuration reference.
- [CONTRIBUTING](../CONTRIBUTING.md): upstream contribution; [CHANGELOG](../CHANGELOG.md):
  история опубликованных версий.

## Решения и исследования upstream

| Документ                                                                                                                                 | Как использовать                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [ADR-001: ignore](adr/001-one-skipignored-flag-owns-both-exclusion-rules.md)                                                             | Принятое upstream-решение; сохранять единую семантику исключений                 |
| [ADR-002: legacy sunset](adr/002-legacy-protocol-paths-sunset.md)                                                                        | Принятое правило удаления legacy-путей; не удалять их досрочно ради упрощения    |
| [ADR-003: legacy HTTP](adr/003-http-serves-2025-era-clients-statelessly.md)                                                              | Принятое решение о stateless fallback                                            |
| [OAuth spike](plan/2026-09-15-oauth-resource-server/design.md)                                                                           | Исследование, prototype удалён; production OAuth этим не реализован              |
| [SDK hook deletion map](plan/2026-09-15-sdk-listen-hook/deletion-map.md) и [issue draft](plan/2026-09-15-sdk-listen-hook/issue-draft.md) | Исследовательские материалы и будущий cleanup, не готовая задача текущего пилота |

Новые задачи лежат в `docs/tasks/`; папка `docs/plan/` сохраняет upstream-историю.
Новый ADR нужен при устойчивом изменении архитектурного контракта, а обычное
обоснование реализации достаточно записать в карточке задачи.

`docs/project/status.md` отвечает за статус; task card — за scope, acceptance и
свидетельства реализации; baseline — за исторические измерения. Не копировать
меняющиеся статусы в несколько документов. После изменения поведения обновлять
его reference и соответствующий task record.

В Git попадают обезличенные требования, решения, synthetic fixtures и итоги
проверок. Рабочие данные предприятия, исходный чат, секреты, CSV/ZIP и подробные
локальные логи остаются за его пределами. Игнорируемые `reports/` и `.tmp/` удобны
для локальных материалов, но не являются обязательными зависимостями новой задачи.
