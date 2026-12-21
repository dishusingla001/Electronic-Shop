# BrandMart design system

This document records the original visual design. The current API integration, authentication and data boundaries are described in [INTEGRATION.md](INTEGRATION.md) and the root README.

## Identity

An original folded orange lightning mark, lowercase wordmark, and the line “Good tech. Great possibilities.” connect considered retail with an approachable technology brand. Editorial whitespace, close product photography, helpful microcopy, and restrained motion keep the experience focused.

## Tokens

| Token        | Value     | Use                                      |
| ------------ | --------- | ---------------------------------------- |
| Background   | `#fcfbf8` | Warm, quiet page canvas                  |
| Foreground   | `#232622` | Primary text                             |
| Primary      | `#ce4425` | Readable white text on action buttons    |
| Brand orange | `#eb542e` | Logo and decorative accents              |
| Secondary    | `#273526` | AI and supporting calls to action        |
| Muted        | `#f1f0ec` | Cards and discovery surfaces             |
| Border       | `#e7e7e0` | Low-contrast separators                  |
| Sage         | `#8ea869` | Analytics and supporting accents         |
| Heading font | Manrope   | Editorial and dashboard headings         |
| Body font    | DM Sans   | Navigation, body text, forms, and tables |

Spacing uses an approximately 4px rhythm. Store pages use a 1360px maximum container, 48px desktop gutters and 20px mobile gutters. Cards use 10–16px corners; primary buttons use 8px corners.

## Components and behaviour

Radix powers accessible modal dialogs and product tabs. Button variants use class-variance-authority, Slot composition, and Tailwind utilities, following shadcn/ui conventions. Shared product cards, images with fallback art, quantities, search fields, summaries, state displays, metric cards, chart panels, and export actions are used across routes.

The storefront has one clear primary action per major section. The admin workspace provides persistent navigation, explicit API-data status, searchable tables, and contextual dialogs. Market Intelligence is a distinct workspace with its own navigation and evidence disclosures.

## Accessibility and responsiveness

Semantic landmarks, skip links, labelled controls, native form constraints, keyboard focus indicators, Radix focus trapping, named icon buttons, live status announcements, meaningful image alt text, reduced-motion settings, and chart descriptions are included. Tables scroll horizontally where their column relationships need to be preserved. Mobile navigation is collapsible and dialogs fit small viewports.

## Typography

DM Sans is the body and interface font; Manrope is reserved for headings. Both are self-hosted variable fonts, preloaded from the local font directory. Headings use explicit semibold/bold weights and moderate tracking (−0.015em to −0.035em), avoiding the previous thin, tightly packed appearance. Base heading styles live in Tailwind's base layer so utility spacing and weights can work normally.

Body text is 15px with 1.6 line height. Form labels are 14px/600; input/select text is 16px to remain readable on mobile; secondary copy is normally 13–14px. Dashboard columns and metadata use a 12px minimum. Buttons use 13–14px semibold labels, natural wrapping, and flexible heights. Primary action color is a deeper orange for readable white labels; the brand mark retains its orange accent.

Account forms use full-width fields, separate contact preferences, and clear help text below the password action. Shared forms stack below 768px. Storefront account actions move to the mobile menu below 1000px so text never has to shrink to fit the header.

## State and integration boundaries

The current app uses the Express/PostgreSQL API for commerce and account data, with real loading/error/empty states. Market research and LLM explanations require configured providers and show explicit unavailable states when missing. See INTEGRATION.md for authentication, transactional stock/order/payment behavior and remaining deployment requirements.
