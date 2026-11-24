import {it} from 'node:test';
import assert from 'node:assert/strict';
import {dailyReportContent} from '../src/lib/db/pg-daily-reports';
import {autoSummary} from '../src/lib/daily-report-shared';
it('validates report dates, narrative bounds, mood, status and overnight shift times',()=>{
 const value=dailyReportContent({report_date:'2030-02-28',status:'submitted',summary:'Reviewed daily work summary',mood:4,shift_start:'22:00',shift_end:'06:00'});assert.equal(value.mood,4);assert.equal(value.shift_end,'06:00');
 for(const body of [{report_date:'2030-02-30'},{mood:6},{status:'approved'},{status:'submitted',summary:'short'},{shift_start:'24:00'},{blockers:'x'.repeat(10001)}])assert.throws(()=>dailyReportContent({report_date:'2030-02-28',...body}));
});
it('shares real activity summary wording without treating estimated ticket minutes as recorded work',()=>{
 const value=autoSummary({workedMinutes:0,ticketCount:1,tickets:[{number:'T-1',minutes:45,estimated:true,customer:'Fixture',device:'Unit',status:'Queued',statusColor:'#000000'}],statusChanges:[],notes:[],deliveries:0,estimatesApproved:0});assert(value.includes('۱'));assert(!value.includes('۴۵'));assert(!value.includes('دقیقه'));
});
