export const MANAGED_STAGES={general:'داشبورد عمومی؛ در انتظار ارجاع',diagnosis:'عیب‌یابی و تهیهٔ برآورد',manager_review:'بررسی مدیر تعمیرات',owner_review:'بررسی مسئول تأیید هزینه',customer_approval:'در انتظار تأیید مشتری',approved_queue:'تأییدشده؛ در انتظار ارجاع تعمیر',repair:'انجام تعمیر',reception:'پذیرش؛ آمادهٔ تحویل'} as const;
export type ManagedStage=keyof typeof MANAGED_STAGES;
