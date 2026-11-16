import type {NextRequest} from 'next/server';
import {getDb} from '@/lib/db/schema';
import {requireSession,requirePerm,ok,fail,HttpError} from '@/lib/api';
import {smsIrRequest,SmsGatewayError,smsSetting} from '@/lib/sms-provider';
export async function GET(req:NextRequest){try{const session=requireSession(req);requirePerm(session,'settings.edit');if(!['owner','admin'].includes(session.user.role))throw new HttpError(403,'دسترسی مدیر ارشد لازم است.');const db=getDb();if(smsSetting(db,'sms_provider')!=='smsir')throw new HttpError(409,'ابتدا درگاه sms.ir را در تنظیمات انتخاب و ذخیره کنید.');const credit=await smsIrRequest(db,'credit'),lines=await smsIrRequest(db,'line');return ok({credit:credit.data,lines:lines.data});}catch(error){return fail(error instanceof SmsGatewayError?new HttpError(502,error.message):error);}}
