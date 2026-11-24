
import {postgresFinancialRequest} from '@/lib/db/pg-financial-http';
import {PostgresCustomersRepository} from '@/lib/db/pg-customers';
import {postgresFailure} from '@/lib/db/pg-http';
import { NextRequest } from "next/server";

export async function GET(req: NextRequest) {
  {
   try{
    const {database,schema,token,branchId}=await postgresFinancialRequest(req,'customers.view'),q=(req.nextUrl.searchParams.get('q')??'').trim();
    if(q.length<2)return Response.json({customers:[]},{headers:{'Cache-Control':'no-store'}});
    const data=await new PostgresCustomersRepository(database,schema).list(token,branchId,{q,perPage:6});
    return Response.json({customers:data.customers.map(c=>({id:c.id,first_name:c.first_name,last_name:c.last_name,company:c.company,mobile:c.mobile,email:c.email,price_type:c.price_type,is_vip:c.is_vip,salutation:c.salutation}))},{headers:{'Cache-Control':'no-store'}});
   }catch(error){return postgresFailure(error);}
  }

}
