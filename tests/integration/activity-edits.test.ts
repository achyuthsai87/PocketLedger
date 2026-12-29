import {afterEach,expect,it} from 'vitest';
import {PocketLedgerDB} from '@/data/db';
import {createAccount,addEntry} from '@/data/repo';
import {editActivity} from '@/data/activityEdits';
import {createBackup,readBackup,restoreBackup} from '@/data/backup';

const db=new PocketLedgerDB('edit-'+crypto.randomUUID());
afterEach(async()=>{await db.delete();});
async function sample(){
  await db.open();
  const accountId=await createAccount(db,{name:'Test',accountType:'checking',currencyCode:'USD',openingBalanceMinor:0,openingDate:'2026-01-01'});
  const data={accountId,date:'2026-02-01',amountMinor:800};
  const buy=await addEntry(db,{...data,type:'expense',categoryId:'sys-dining'});
  const refund=await addEntry(db,{...data,type:'refund',amountMinor:200,categoryId:'sys-dining',refundOfId:buy});
  const split=await addEntry(db,{...data,type:'expense',splits:[{categoryId:'sys-shopping',amountMinor:200},{categoryId:'sys-dining',amountMinor:600}]});
  return {buy,refund,split};
}
async function rows(...ids:string[]){
  return (await db.entries.bulkGet(ids)).map(e=>e!);
}
it('rolls back a mixed split selection and preserves links when moving a purchase and refund',async()=>{
  const {buy,refund,split}=await sample();
  const original=await db.postings.toArray();
  const edit={kind:'category',id:'sys-health'} as const;
  await expect(editActivity(db,await rows(buy,split),edit)).rejects.toThrow(/split/);
  expect(await db.postings.toArray()).toEqual(original);
  await editActivity(db,await rows(buy,refund),edit);
  expect(await db.postings.toArray()).toEqual(original.map(l=>l.ledgerKind==='category'&&[buy,refund].includes(l.entryId)?{...l,ledgerId:'sys-health'}:l));
  expect((await db.entries.get(refund))?.refundOfId).toBe(buy);
});
it('preserves reviews and deduplicated tags in backup and rejects stale changes',async()=>{
  const {buy,split}=await sample();
  const ids=[buy,split];
  await editActivity(db,await rows(...ids),{kind:'review',reviewed:true});
  await editActivity(db,await rows(...ids),{kind:'add',tags:'travel, Travel, books'});
  await editActivity(db,await rows(...ids),{kind:'remove',tags:'BOOKS'});
  const stale=await rows(...ids);
  stale[1]!.updatedAt='stale';
  await expect(editActivity(db,stale,{kind:'review',reviewed:false})).rejects.toThrow(/changed/);
  const backup=await readBackup(JSON.stringify(await createBackup(db,'0.57.1')));
  if(!backup.ok) throw Error(backup.errors.join());
  await restoreBackup(db,backup.backup);
  for(const e of await rows(...ids)) expect(e).toMatchObject({reviewed:true,tags:['travel']});
});
