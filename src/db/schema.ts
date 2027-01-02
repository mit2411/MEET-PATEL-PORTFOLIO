import { relations } from 'drizzle-orm';
import { boolean, integer, pgSchema, serial, text, timestamp } from 'drizzle-orm/pg-core';

// Dedicated isolated PostgreSQL schema exclusively for Meet Patel's Portfolio
export const portfolioSchema = pgSchema('meet_portfolio');

export const users = portfolioSchema.table('mp_portfolio_users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  role: text('role').notNull().default('user'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bookings = portfolioSchema.table('mp_portfolio_bookings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  clientName: text('client_name').notNull(),
  clientEmail: text('client_email').notNull(),
  phone: text('phone').notNull().default(''),
  meetingType: text('meeting_type').notNull(),
  appointmentDate: text('appointment_date').notNull(),
  appointmentTime: text('appointment_time').notNull(),
  agenda: text('agenda').notNull(),
  status: text('status').notNull().default('pending'),
  adminNote: text('admin_note').notNull().default(''),
  confirmationEmailSent: boolean('confirmation_email_sent').notNull().default(false),
  confirmedAt: timestamp('confirmed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const messages = portfolioSchema.table('mp_portfolio_messages', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  senderName: text('sender_name').notNull(),
  senderEmail: text('sender_email').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  status: text('status').notNull().default('unread'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const portalAccess = portfolioSchema.table('mp_portfolio_portal_access', {
  id: serial('id').primaryKey(),
  portalKey: text('portal_key').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const siteSettings = portfolioSchema.table('mp_portfolio_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  settingValue: text('setting_value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const payments = portfolioSchema.table('mp_portfolio_payments', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  invoiceNumber: text('invoice_number').notNull().unique(),
  clientName: text('client_name').notNull(),
  clientEmail: text('client_email').notNull(),
  clientPhone: text('client_phone').notNull().default(''),
  projectTitle: text('project_title').notNull(),
  websiteUrl: text('website_url').notNull().default(''),
  packageName: text('package_name').notNull(),
  currency: text('currency').notNull().default('INR'),
  amount: integer('amount').notNull(),
  paymentMethod: text('payment_method').notNull(),
  transactionRef: text('transaction_ref').notNull(),
  notes: text('notes').notNull().default(''),
  status: text('status').notNull().default('pending'),
  confirmToken: text('confirm_token').notNull().unique(),
  receiptToken: text('receipt_token').notNull(),
  adminNote: text('admin_note').notNull().default(''),
  confirmedAt: timestamp('confirmed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  bookings: many(bookings),
  messages: many(messages),
  payments: many(payments),
}));

export const bookingsRelations = relations(bookings, ({ one }) => ({
  user: one(users, {
    fields: [bookings.userId],
    references: [users.id],
  }),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  user: one(users, {
    fields: [messages.userId],
    references: [users.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  user: one(users, {
    fields: [payments.userId],
    references: [users.id],
  }),
}));
