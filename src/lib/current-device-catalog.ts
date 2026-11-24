import {cache} from 'react';

import {readyApplicationPostgres} from './db/pg-application';
import {readPostgresDeviceCatalog} from './db/pg-device-catalog';

/** Request-local metadata reuse for protected server-rendered views. */
export const currentDeviceCatalog=cache(async()=>{const {database,schema}=await readyApplicationPostgres();return readPostgresDeviceCatalog(database,schema);});
