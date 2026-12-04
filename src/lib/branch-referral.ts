export const branchReferralLabels = {
  pending: 'در انتظار پاسخ',
  accepted: 'پذیرفته‌شده',
  returned: 'نتیجه ارسال شده',
  closed: 'بسته‌شده',
  rejected: 'ردشده',
  withdrawn: 'پس‌گرفته‌شده',
} as const;

export type BranchReferralState = keyof typeof branchReferralLabels;
export const branchReferralViews = {
  all: 'همه',
  action: 'نیازمند اقدام',
  active: 'در جریان',
  archive: 'پایان‌یافته',
} as const;
export type BranchReferralView = keyof typeof branchReferralViews;

export const branchReferralNextStep: Record<BranchReferralState, string> = {
  pending: 'شعبهٔ مقصد باید دریافت دستگاه را تأیید یا درخواست را رد کند.',
  accepted: 'شعبهٔ مقصد باید نتیجهٔ کار را ثبت کند و دستگاه را برگرداند.',
  returned: 'شعبهٔ مبدأ باید دریافت دستگاه و نتیجه را تأیید کند.',
  closed: 'شعبهٔ مبدأ دریافت دستگاه و نتیجه را تأیید کرده است.',
  rejected: 'شعبهٔ مقصد درخواست را رد کرده است.',
  withdrawn: 'شعبهٔ مبدأ درخواست را پس گرفته است.',
};

export const branchReferralActions = {
  accept: {label: 'پذیرش ارجاع', side: 'destination', from: ['pending'], to: 'accepted'},
  reject: {label: 'رد ارجاع', side: 'destination', from: ['pending'], to: 'rejected'},
  withdraw: {label: 'پس‌گرفتن ارجاع', side: 'source', from: ['pending'], to: 'withdrawn'},
  return: {label: 'بازگرداندن با نتیجه', side: 'destination', from: ['accepted'], to: 'returned'},
  close: {label: 'تأیید دریافت نتیجه', side: 'source', from: ['returned'], to: 'closed'},
} satisfies Record<string, {label: string; side: 'source' | 'destination'; from: BranchReferralState[]; to: BranchReferralState}>;

export type BranchReferralAction = keyof typeof branchReferralActions;
export type BranchReferral = {
  id: number;
  version: number;
  ticketId: number | null;
  ticketNumber: string;
  ticketStatus: string;
  device: string;
  source: string;
  destination: string;
  state: BranchReferralState;
  actions: BranchReferralAction[];
  canRecordWork:boolean;
  workNotes:{id:number;actor:string;note:string;at:string}[];
  events: {version: number; state: BranchReferralState; actor: string; note: string; at: string; status: string|null}[];
};
