export type RepairOrder = {
 id:number;number:string;customer_id:number;status_name:string;status_color:string;priority:string;
 first_name:string|null;last_name:string|null;salutation:string|null;mobile:string|null;
 brand:string|null;model:string|null;type:string;serial:string|null;imei:string|null;
 tech_name:string|null;avatar_color:string|null;branch_name:string;source:string|null;problem:string|null;
 created_at:string;estimated_completion:string|null;delivered_at:string|null;delivered_by_name:string|null;
 group_receipt_id:string|null;
};
