# Architecture decision records

Each ADR records one architectural choice: the context, the decision, the options we rejected and the consequences. ADRs are the public source of truth for why the code looks the way it does.

| ADR                                                      | Title                                                                 | Status                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| [0001](0001-modular-monolith.md)                         | Modular monolith with framework-agnostic modules                      | Accepted                                              |
| [0002](0002-multi-tenancy-shared-db-rls.md)              | Multi-tenancy: shared database, `tenant_id` and RLS                   | Accepted                                              |
| [0003](0003-technology-stack.md)                         | Technology stack                                                      | Accepted                                              |
| [0004](0004-open-core-boundary.md)                       | Open core: public AGPL core + private commercial repository           | Accepted                                              |
| [0005](0005-module-contract-define-module.md)            | Module and plugin contract: `defineModule`                            | Accepted                                              |
| [0006](0006-i18n-two-layers.md)                          | i18n in two layers                                                    | Accepted                                              |
| [0007](0007-video-provider-adapter.md)                   | Video provider adapter, Bunny Stream first                            | Accepted                                              |
| [0008](0008-tenant-context-and-database-roles.md)        | Tenant context and database roles                                     | Accepted                                              |
| [0009](0009-authentication-with-better-auth.md)          | Authentication with Better Auth                                       | Accepted; superseded in part by ADR 0013 and ADR 0047 |
| [0010](0010-module-registry-and-events.md)               | Module registry and events                                            | Accepted; maintenance superseded by 0021              |
| [0011](0011-interface-messages-and-overrides.md)         | Interface messages and tenant overrides                               | Accepted                                              |
| [0012](0012-creator-panel-routes-and-session-checks.md)  | Creator panel routes and session checks                               | Accepted; usage slot decided by 0052                  |
| [0013](0013-creator-sign-up-terms-and-google-linking.md) | Creator sign-up: terms, Google account linking and verification links | Accepted                                              |
| [0014](0014-platform-setup-and-onboarding.md)            | Platform setup and onboarding                                         | Accepted                                              |
| [0015](0015-platform-deletion-and-data-export.md)        | Platform deletion and data export                                     | Accepted; events superseded by 0017                   |
| [0016](0016-two-factor-for-google-sign-in.md)            | Two-step verification for Google sign-in                              | Accepted                                              |
| [0017](0017-deletion-events-and-owner-notices.md)        | Deletion events and owner notices                                     | Accepted                                              |
| [0018](0018-usage-limits-extension-point.md)             | Usage limits extension point, for the hosted edition only             | Accepted; filling the usage slot superseded by 0052   |
| [0019](0019-page-builder-puck-prototype.md)              | Page builder: Puck with per-device fields                             | Accepted; rendering and hiding superseded by 0020     |
| [0020](0020-page-styles.md)                              | Page styles: five devices, states and a compiled stylesheet           | Accepted; containment superseded by 0026              |
| [0021](0021-job-queue-maintenance.md)                    | Job queue maintenance by the application role                         | Accepted                                              |
| [0022](0022-builder-elements-and-rich-text.md)           | Builder elements, safe rich text and editing in place                 | Accepted                                              |
| [0023](0023-courses-search-and-generated-migrations.md)  | Courses, module search and generated migrations                       | Accepted                                              |
| [0024](0024-builder-style-panel.md)                      | Builder style panel and an accessible editor                          | Accepted                                              |
| [0025](0025-video-and-file-storage.md)                   | Video and file storage                                                | Accepted                                              |
| [0026](0026-builder-classes-and-custom-css.md)           | Builder classes and custom CSS                                        | Accepted                                              |
| [0027](0027-pages-module.md)                             | Pages module                                                          | Accepted                                              |
| [0028](0028-student-accounts-and-access.md)              | Student accounts and access                                           | Accepted                                              |
| [0029](0029-learning-progress-and-lesson-comments.md)    | Learning progress and lesson comments                                 | Accepted                                              |
| [0030](0030-payments-stripe-connect.md)                  | Payments: Stripe Connect, own keys and course sales                   | Accepted                                              |
| [0031](0031-lesson-content-in-the-page-builder.md)       | Lesson content in the page builder                                    | Accepted                                              |
| [0032](0032-products-and-cart.md)                        | Products, one cart and one creator panel                              | Accepted                                              |
| [0033](0033-invoicing-through-invoicing-services.md)     | Invoicing through invoicing services                                  | Accepted                                              |
| [0034](0034-coupons-and-cart-offers.md)                  | Coupons and cart offers                                               | Accepted                                              |
| [0035](0035-products-panel-workspace.md)                 | The products panel as a workspace                                     | Accepted                                              |
| [0036](0036-transactional-emails.md)                     | Transactional emails                                                  | Accepted                                              |
| [0037](0037-orders-and-refunds.md)                       | Orders, order detail and refunds                                      | Accepted                                              |
| [0038](0038-students-and-csv-import.md)                  | Students, student detail and the CSV import                           | Accepted                                              |
| [0039](0039-installment-plans-and-overdue-payments.md)   | Installment plans in the panel and overdue installments               | Accepted                                              |
| [0040](0040-theme-sdk.md)                                | Theme SDK and public themes                                           | Accepted                                              |
| [0041](0041-storefront-and-student-account.md)           | Storefront, product pages and the student's account                   | Accepted                                              |
| [0042](0042-legal-links-and-consents.md)                 | The creator's legal links and the buyers' consents                    | Accepted                                              |
| [0043](0043-sales-pages.md)                              | Sales pages                                                           | Accepted                                              |
| [0044](0044-lead-magnet-pages.md)                        | Lead magnet pages                                                     | Accepted                                              |
| [0045](0045-refunds-that-fail-and-stripe-test-mode.md)   | Refunds that fail, and tests on Stripe itself                         | Accepted                                              |
| [0046](0046-funnels-module.md)                           | Funnels module                                                        | Accepted                                              |
| [0047](0047-sign-up-closes-with-the-platform.md)         | Sign-up closes once the installation has its platform                 | Accepted                                              |
| [0048](0048-disputes-and-unpaid-coupons.md)              | Disputes, unpaid coupon uses, names in unconfirmed emails             | Accepted                                              |
| [0049](0049-mailing-integration.md)                      | Mailing integration: MailerLite and ActiveCampaign                    | Accepted                                              |
| [0050](0050-funnel-canvas-editor.md)                     | Funnel canvas editor                                                  | Accepted                                              |
| [0051](0051-own-stripe-test-keys.md)                     | Selling with a platform's own Stripe test keys                        | Accepted                                              |
| [0052](0052-panel-extension-points.md)                   | Panel extension points for builds based on this app                   | Accepted                                              |
| [0053](0053-funnel-access-coupons-and-progress.md)       | Funnel steps: access, personal coupons and course progress            | Accepted                                              |
| [0054](0054-funnel-notices-alerts-and-entries.md)        | Funnels: messages, alerts, dates and more ways in                     | Accepted                                              |
| [0055](0055-quizzes.md)                                  | Quizzes                                                               | Accepted                                              |
| [0056](0056-assignments.md)                              | Assignments                                                           | Accepted                                              |
| [0057](0057-certificates.md)                             | Certificates                                                          | Accepted                                              |
| [0058](0058-bookings.md)                                 | Bookings                                                              | Accepted                                              |
| [0059](0059-google-calendar-meet-and-zoom.md)            | Google Calendar, Meet and Zoom for bookings                           | Accepted                                              |

## Writing a new ADR

- File name: `NNNN-short-title.md`, next free number.
- Sections: **Status** (Proposed / Accepted / Superseded by NNNN), **Date**, **Context**, **Decision**, **Alternatives considered**, **Consequences**.
- Write one when you choose between architectural options. Never edit the decision of an accepted ADR; write a new one that supersedes it.
