/** Recognize only documented transient database states. Never replay a financial operation here. */
export function databaseContention(error:unknown){
 if(!error||typeof error!=='object')return false;const value=error as {code?:unknown;errcode?:unknown};
 return typeof value.code==='string'&&['40001','40P01','55P03'].includes(value.code);
}
