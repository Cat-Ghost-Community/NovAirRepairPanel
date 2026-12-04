/** A managed handoff owns review, approval and return-to-reception stages. */
export function managedStatusTransition(stage:string|null,next:string) {
 if(!stage||next==='Cancelled')return true;
 if(stage==='diagnosis')return ['Received','Waiting for Diagnosis','Diagnosing','Unrepairable','No Fault Found'].includes(next);
 if(stage==='repair')return ['In Repair','Waiting for Parts','Parts Available','Quality Control','Returned for Rework','Unrepairable','No Fault Found'].includes(next);
 return false;
}

export function repairStatusOptions(current:string,configured:readonly string[],managedStage:string|null,hasWorker:boolean) {
 if(current==='Quality Control')return [];
 return configured.filter(next=>next!=='Delivered'&&next!=='Cancelled'&&managedStatusTransition(managedStage,next)&&
  (hasWorker||!['Diagnosing','In Repair','Quality Control'].includes(next)));
}
