import {postgresLiveChannel} from './pg-live-migration';
import type {PostgresDatabase} from './postgres';

type Listener = {update:(payload:string)=>void; close:()=>void};
type Connection = {listeners:Set<Listener>; start:Promise<()=>void>};
const state = globalThis as typeof globalThis & {repaidLiveConnections?:WeakMap<PostgresDatabase,Connection>};
const connections = state.repaidLiveConnections ??= new WeakMap<PostgresDatabase,Connection>();

export async function subscribePostgresLive(db:PostgresDatabase,schema:string,listener:Listener) {
  let connection = connections.get(db);
  if (!connection) {
    const listeners = new Set<Listener>();
    const start = db.listen(postgresLiveChannel(schema),payload=>{
      for (const subscriber of listeners) subscriber.update(payload);
    },()=>{
      if (connections.get(db)?.listeners===listeners) connections.delete(db);
      for (const subscriber of listeners) subscriber.close();
    });
    connection = {listeners,start};
    connections.set(db,connection);
  }
  connection.listeners.add(listener);
  try { await connection.start; }
  catch(error) {
    connection.listeners.delete(listener);
    if(connections.get(db)===connection)connections.delete(db);
    throw error;
  }
  return ()=>connection.listeners.delete(listener);
}
