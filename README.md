# 🛍️ Clean Shop — NestJS Clean Architecture & DDD Showcase

A modular e-commerce backend built with **NestJS** to practise **Clean Architecture (Hexagonal / Ports & Adapters)**, **Domain-Driven Design (DDD)**, and **CQRS (Command Query Responsibility Segregation)** with an event-driven **Saga**.

> **About this project:** I built it by following a Udemy course, and the architecture (Hexagonal, CQRS) and Drizzle ORM are the course's choices. It is a learning project, not a production system. See [Changes After the Course](#-changes-after-the-course) and [Known Limitations](#-known-limitations).

---

## 📑 Table of Contents

- [Architectural Highlights](#-architectural-highlights)
- [Tech Stack](#-tech-stack)
- [Project Structure & Layers](#-project-structure--layers)
- [Module Breakdown](#-module-breakdown)
- [Order Fulfillment Workflow (Saga Pattern)](#-order-fulfillment-workflow-saga-pattern)
- [Getting Started](#-getting-started)
  - [Prerequisites](#prerequisites)
  - [Environment Setup](#environment-setup)
  - [Running Infrastructure (Docker Compose)](#running-infrastructure-docker-compose)
  - [Database Migrations (Drizzle ORM)](#database-migrations-drizzle-orm)
  - [Stripe Webhook Listener](#stripe-webhook-listener)
  - [Starting the Application](#starting-the-application)
- [API Reference](#-api-reference)
  - [Customers](#1-customers-customers)
  - [Products](#2-products-products)
  - [Orders](#3-orders-orders)
  - [Payments](#4-payments-payments)
- [Testing](#-testing)
- [Changes After the Course](#-changes-after-the-course)
- [Known Limitations](#-known-limitations)
- [Scripts](#-scripts)

---

## 🏛️ Architectural Highlights

- **Clean Architecture & Hexagonal Ports & Adapters:** Business logic does not depend on the ORM, Stripe, or SMTP; those sit behind ports. The domain and application layers do depend on NestJS itself: aggregates extend the `AggregateRoot` of `@nestjs/cqrs`, and handlers use Nest decorators.
- **Domain-Driven Design (DDD):**
  - **Aggregates & Entities:** Rich domain models encapsulating business invariants and state transitions (e.g., `Order`, `Payment`, `Customer`, `Product`).
  - **Value Objects:** Immutable objects with self-validation (`Money`, `Email`, `OrderId`, `OrderStatus`, `ShippingAddress`, `Sku`).
  - **Domain Events:** Decoupled event propagation for cross-boundary side-effects (`OrderPlacedEvent`, `OrderConfirmedEvent`, `OrderShippedEvent`, `PaymentCompletedEvent`).
- **CQRS (Command Query Responsibility Segregation):**
  - **Commands (`CommandBus`):** Intent-driven mutation use cases. Each handler saves the aggregate first and publishes its events afterwards.
  - **Queries (`QueryBus`):** Read use cases kept apart from writes. They load the same aggregates from the same tables; there is no separate read model.
- **Saga Pattern (Reactivity with RxJS):**
  - Cross-module coordination inside one process using a `@Saga()` handler. It reacts to `PaymentCompletedEvent` and dispatches `ConfirmOrderCommand`. There are no compensating commands yet.
- **Polyglot Persistence:**
  - Dynamic repository injection via dependency inversion: The `Product` module switches between **PostgreSQL (Drizzle ORM)** and **MongoDB** based on environment configuration (`DATABASE=postgres` or `DATABASE=mongodb`). Ordering works only with `postgres`, see [Known Limitations](#-known-limitations).
- **Domain Exception Handling:** Custom global exception filters (`DomainExceptionFilter`, `ApplicationExceptionFilter`) mapping business rule errors to appropriate semantic HTTP status codes.

---

## 🧰 Tech Stack

| Technology | Purpose |
| :--- | :--- |
| **[NestJS 11](https://nestjs.com/)** | Extensible enterprise Node.js framework |
| **[@nestjs/cqrs](https://docs.nestjs.com/recipes/cqrs)** | CQRS buses (CommandBus, QueryBus, EventBus, Saga) |
| **[TypeScript 5.7](https://www.typescriptlang.org/)** | Strongly typed JavaScript |
| **[Drizzle ORM 0.45](https://orm.drizzle.team/)** | High-performance TypeScript ORM for PostgreSQL |
| **[PostgreSQL](https://www.postgresql.org/)** | Primary relational database |
| **[MongoDB](https://www.mongodb.com/)** | Document database for catalog polyglot persistence |
| **[Stripe SDK](https://stripe.com)** | Payment processing via Checkout Sessions & Webhooks |
| **[Nodemailer](https://nodemailer.com/)** | Transactional email notifications |
| **[Docker & Compose](https://www.docker.com/)** | Local infrastructure containerization |

---

## 📂 Project Structure & Layers

Every bounded context follows the same 4-layer structure (by convention, no lint rule enforces it):

```
src/{module-name}/
├── domain/                      # 1. Domain Layer (Pure TypeScript)
│   ├── entities/                # Aggregate Roots and Entities
│   ├── value-objects/           # Self-validating Value Objects
│   └── events/                  # Domain Events
├── application/                 # 2. Application Layer (Use Cases)
│   ├── ports/                   # Inbound & Outbound Interfaces (Repositories, Services)
│   ├── use-cases/               # Command definitions & CommandHandlers
│   ├── queries/                 # Query definitions & QueryHandlers
│   ├── events/                  # EventHandlers
│   └── sagas/                   # Reactive Sagas (cross-module coordination)
├── infrastructure/              # 3. Infrastructure Layer (Adapters)
│   └── adapters/                # Drizzle ORM, MongoDB, Stripe, Nodemailer implementations
└── presentation/                # 4. Presentation Layer (Delivery)
    ├── dtos/                    # Request & Response Data Transfer Objects
    └── {name}.controller.ts     # HTTP REST Controllers
```

---

## 📦 Module Breakdown

1. **`customers` (`/customers`):**
   - Customer registration, management, and profile lookups.
   - Dispatches transactional welcome / notification emails via `NotificationPort` adapters.
2. **`product` (`/products`):**
   - Catalog management supporting polyglot persistence (switchable between PostgreSQL and MongoDB).
3. **`order` (`/orders`):**
   - Manages order lifecycles: `PENDING` ➔ `CONFIRMED` ➔ `SHIPPED` ➔ `DELIVERED` (or `CANCELLED`).
   - Verifies customer and product existence through decoupled ports (`CustomerPort`, `ProductPort`) rather than direct database joins.
   - Takes product names and prices from the catalog through `ProductPort`. A client sends only product IDs and quantities.
   - Houses the `OrderFulfillmentSaga` to coordinate cross-context order fulfillment.
4. **`payment` (`/payments`):**
   - Handles Stripe Checkout session creation and processes cryptographically signed Stripe webhooks (`/payments/webhook`).
   - Emits `PaymentCompletedEvent` upon successful payment verification.
5. **`shared`:**
   - Common base classes (`AggregateRoot`, `Entity`, `Money`, `UniqueId`).
   - Shared database providers (Drizzle PostgreSQL & MongoDB).
   - Global HTTP exception filters for domain exceptions.

---

## 🔄 Order Fulfillment Workflow (Saga Pattern)

The payment and fulfillment cycle is decoupled across modules through domain events and the **Saga Pattern**:

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant API as Order & Payment APIs
    participant Stripe as Stripe Gateway
    participant OrderModule as Order Module
    participant PaymentModule as Payment Module
    participant Saga as OrderFulfillmentSaga
    participant Notification as Notification Service

    Customer->>API: 1. POST /orders (Place Order)
    API->>OrderModule: PlaceOrderCommand
    OrderModule-->>Customer: Order placed (Status: PENDING)

    Customer->>API: 2. POST /payments (Initiate Checkout)
    API->>PaymentModule: CreatePaymentCommand
    PaymentModule->>Stripe: Create Checkout Session
    PaymentModule-->>Customer: Returns Stripe Checkout URL

    Customer->>Stripe: 3. Pays on Stripe Checkout
    Stripe->>API: 4. POST /payments/webhook (checkout.session.completed)
    API->>PaymentModule: ConfirmPaymentCommand
    PaymentModule->>PaymentModule: Complete Payment (Status: SUCCEEDED)
    PaymentModule--)Saga: Emits PaymentCompletedEvent

    Note over Saga: Reactive Saga intercepts event
    Saga->>OrderModule: Dispatches ConfirmOrderCommand(orderId)
    OrderModule->>OrderModule: Order.confirm() (Status: CONFIRMED)
    OrderModule--)Notification: Emits OrderConfirmedEvent
    Notification->>Customer: Sends "Order Ready to Ship" Email
```

---

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (>= 20.x recommended)
- [npm](https://www.npmjs.com/) (>= 10.x)
- [Docker](https://www.docker.com/) & Docker Compose
- [Stripe CLI](https://stripe.com/docs/stripe-cli) (for local webhook testing)

### Environment Setup

Copy the example environment file and configure your credentials:

```bash
cp .env.example .env
```

Key environment variables:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `POSTGRES_DATABASE_URL` | PostgreSQL connection URL | `postgresql://postgres:postgres@localhost:5432/clean_shop` |
| `MONGODB_URI` | MongoDB connection URI | `mongodb://localhost:27017` |
| `DATABASE` | Product repository provider (`postgres` or `mongodb`) | `postgres` |
| `SMTP_HOST` / `SMTP_PORT` | SMTP provider settings (e.g. Mailtrap) | `sandbox.smtp.mailtrap.io:2525` |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_test_...`) | — |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret (`whsec_...`) | — |

### Running Infrastructure (Docker Compose)

Spin up local PostgreSQL and MongoDB containers:

```bash
docker-compose up -d
```

### Database Migrations (Drizzle ORM)

Apply database schema migrations to PostgreSQL:

```bash
# Generate new migration files if schema changes:
npx drizzle-kit generate

# Run pending migrations:
npx drizzle-kit migrate
```

### Stripe Webhook Listener

For local testing, use the Stripe CLI to forward events directly to your local application:

```bash
stripe listen --forward-to localhost:3000/payments/webhook
```

Copy the printed webhook signing secret (`whsec_...`) into your `.env` file under `STRIPE_WEBHOOK_SECRET`.

### Starting the Application

```bash
# Development mode with hot-reload
npm run start:dev

# Production build
npm run build
npm run start:prod
```

### 📖 Interactive API Documentation (Swagger / OpenAPI)

Once the application is running, access the interactive Swagger UI documentation at:

- **Swagger UI:** [http://localhost:3000/docs](http://localhost:3000/docs)
- **OpenAPI JSON Spec:** [http://localhost:3000/docs-json](http://localhost:3000/docs-json)

---

## 📡 API Reference

### 1. Customers (`/customers`)

#### Register a Customer
- **Method:** `POST /customers`
- **Body:**
```json
{
  "email": "customer@example.com",
  "firstName": "John",
  "lastName": "Doe",
  "phone": "+14155552671"
}
```

#### List Customers
- **Method:** `GET /customers`

#### Get Customer by ID
- **Method:** `GET /customers/:id`

#### Delete Customer
- **Method:** `DELETE /customers/:id`

---

### 2. Products (`/products`)

#### Create a Product
- **Method:** `POST /products`
- **Body:**
```json
{
  "name": "Mechanical Keyboard",
  "description": "Tactile switches",
  "price": 149.99,
  "currency": "USD",
  "sku": "KB-MECH-001",
  "stock": 50
}
```

#### List Products
- **Method:** `GET /products`

#### Get Product by ID
- **Method:** `GET /products/:id`

#### Delete Product
- **Method:** `DELETE /products/:id`

---

### 3. Orders (`/orders`)

#### Place an Order
- **Method:** `POST /orders`
- **Body:**
```json
{
  "customerId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "items": [
    {
      "productId": "4fa85f64-5717-4562-b3fc-2c963f66afa7",
      "quantity": 1
    }
  ],
  "shippingStreet": "123 Main St",
  "shippingCity": "San Francisco",
  "shippingState": "CA",
  "shippingZipCode": "94101",
  "shippingCountry": "US"
}
```
- The unit price comes from the product catalog. Any price or discount in the request is ignored.
- `shippingCountry` is a 2-letter ISO code.

#### List Orders
- **Method:** `GET /orders` *(Optional query parameter: `?customerId=<uuid>`)*

#### Get Order by ID
- **Method:** `GET /orders/:id`

#### Ship Order
- **Method:** `PATCH /orders/:id/ship`
- **Body:**
```json
{
  "trackingNumber": "TRK-9876543210"
}
```

#### Deliver Order
- **Method:** `PATCH /orders/:id/deliver`

#### Cancel Order
- **Method:** `PATCH /orders/:id/cancel`
- **Body:**
```json
{
  "reason": "Customer requested cancellation"
}
```

---

### 4. Payments (`/payments`)

#### Create Checkout Session
- **Method:** `POST /payments`
- **Body:**
```json
{
  "orderId": "6fd56de6-e0e6-481e-947c-9029aab4f8ec",
  "successUrl": "http://localhost:3000/orders/success",
  "cancelUrl": "http://localhost:3000/orders/cancel"
}
```
- **Response:**
```json
{
  "paymentId": "81447680-21a1-4aad-98a3-caf5e369559f",
  "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_test_..."
}
```

#### Stripe Webhook
- **Method:** `POST /payments/webhook`
- **Headers:** `stripe-signature: <signature>`
- **Body:** Raw payload from Stripe. Dispatches `ConfirmPaymentCommand` on `checkout.session.completed`.

---

## 🧪 Testing

```bash
npm run test      # Unit tests: domain rules and command handlers
npm run test:e2e  # HTTP tests: order, payment webhook, saga, cancellation
```

Neither needs Docker. The e2e tests run the real controllers, buses, handlers and saga, and replace only the outbound ports (repositories, Stripe, email) with in-memory fakes. The Drizzle, MongoDB, Stripe and Nodemailer adapters therefore have no automated tests.

---

## 🔧 Changes After the Course

These were made with AI assistance (Claude Code) in [PR #1](https://github.com/erdemnagikho/clean_architecture_with_nestjs/pull/1):

- **Orders are priced from the catalog.** The API used to accept the unit price and discount from the client and pass that amount to Stripe, so a customer could choose their own price. Clients now send only product IDs and quantities.
- **The cancel event is published after the save.** `Order.cancel()` used to publish it immediately, so a failed save could still send a cancellation email. The aggregate now only records the event, and the command handler publishes it once the order is stored.
- **Tests were added** for the domain rules, the command handlers and the order flow over HTTP.

---

## 🚧 Known Limitations

- **No authentication or authorization.** Anyone who can reach the API can list customers, or confirm an order through `PATCH /orders/:id/confirm` without paying.
- **Orders need the PostgreSQL catalog.** `order_items.product_id` is a foreign key to the PostgreSQL `products` table, so with `DATABASE=mongodb` the catalog works but placing an order fails.
- **Events can be lost.** They are published in memory after the save. If the process stops between the two, the email or the saga step never happens. There is no outbox.
- **Stock is stored but not checked or reduced** when an order is placed.
- **Cancelling a paid order does not refund it.**
- **Discounts exist in the domain model only.** No API or pricing rule sets one.
- **No CI pipeline.**

---

## 🛠️ Scripts

```bash
# Code Quality
npm run format      # Prettier formatting
npm run lint        # ESLint check with auto-fix

# Testing
npm run test        # Unit tests
npm run test:watch  # Unit tests in watch mode
npm run test:cov    # Test coverage report
npm run test:e2e    # End-to-end tests

# Database (Drizzle)
npx drizzle-kit generate  # Generate migration SQL
npx drizzle-kit migrate   # Execute migrations
```

---
