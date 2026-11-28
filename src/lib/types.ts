import type { Frequency, GstMode } from './domain/billing';

export interface Client {
  id: number; code: string; name: string; address: string | null; phone: string | null; email: string | null;
  gstin: string | null; pan: string | null; tan: string | null; state_code: string | null; state_name: string | null;
  tds_applicable: boolean; status: 'active' | 'inactive'; opening_outstanding: number; opening_advance: number;
  opening_as_of: string | null; opening_locked: boolean; notes: string | null; assigned_to: string | null;
}

export interface ClientBalance {
  client_id: number; code: string; name: string; status: string; tds_applicable: boolean;
  billed: number; outstanding: number; received: number; tds: number; advance: number; oldest_due: string | null;
}

export interface Engagement {
  id: number; client_id: number; service: string; sac: string | null; frequency: Frequency; fee_per_cycle: number;
  start_month: string; end_month: string | null; active: boolean;
}

export interface Invoice {
  id: number; client_id: number; engagement_id: number | null; status: 'draft' | 'issued' | 'cancelled'; is_opening: boolean;
  invoice_no: string | null; fy: string | null; invoice_date: string; period_start: string | null; period_months: number | null;
  description: string; sac: string | null; amount: number; gst_mode: GstMode; gst_rate: number; taxable_value: number;
  cgst: number; sgst: number; igst: number; total: number; place_of_supply: string | null; cancel_reason: string | null;
}

export interface InvoiceBalance {
  id: number; client_id: number; invoice_no: string | null; invoice_date: string; status: string; is_opening: boolean;
  total: number; received_bank: number; received_cash: number; tds: number; adjusted: number; balance: number;
}

export interface Receipt {
  id: number; client_id: number; receipt_date: string; amount: number;
  method: 'bank' | 'cash' | 'cheque' | 'tds' | 'opening_advance' | 'adjustment';
  bank_transaction_id: number | null; reference: string | null; note: string | null; tds_section: string | null; tds_fy: string | null;
}

export interface FirmSettings {
  firm_name: string; address: string; phone: string; email: string; state_code: string; state_name: string;
  gstin: string | null; pan: string | null; gst_registered: boolean; gst_rate: number; invoice_prefix: string;
  invoice_number_pad: number; default_sac: string; bank_name: string | null; bank_account_no: string | null;
  bank_ifsc: string | null; bank_account_holder: string | null; signature_path: string | null; signatory_label: string;
  invoice_footer: string | null;
}

export interface BankAccount { id: number; bank_name: string; label: string; account_last4: string | null; ifsc: string | null; is_fee_account: boolean; active: boolean }

export interface Category {
  id: number; name: string; direction: 'credit' | 'debit' | 'any'; cash_flow_group: string; is_system: boolean; sort_order: number;
}

export interface BankTxn {
  id: number; bank_account_id: number; import_id: number | null; txn_date: string; narration: string; amount: number;
  balance: number | null; reference: string | null; parsed_vpa: string | null; parsed_name: string | null;
  status: 'unreviewed' | 'matched' | 'classified'; client_id: number | null; category_id: number | null;
  employee_id: number | null; vendor_id: number | null; match_source: 'rule' | 'manual' | null; rule_id: number | null; note: string | null;
}

export interface Employee { id: number; code: string; name: string; phone: string | null; monthly_salary: number; joined_on: string | null; left_on: string | null; active: boolean }
