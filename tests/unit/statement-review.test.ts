import { expect, it } from 'vitest';
import { compare, parseLines } from '@/features/accounts/statement';

const date = '2026-01-19';
const line = {name:'NETFLIX.COM 866-579',amount:-999,date};
const entry = {id:'a',name:'Netflix',amount:-999,date:'2026-01-16',pending:false};
it('recognizes a posted merchant across a three-day delay and flags a price change', () => {
  expect(compare([line],[entry],date,date).results[0]?.status).toBe('Matched');
  expect(compare([{...line,amount:-1099}],[entry],date,date).results[0]?.status).toBe('Amount differs');
});
it('keeps duplicate candidates, pending and opposite-direction entries out of matches', () => {
  expect(compare([line,line],[entry],date,date).results.map(r => r.status)).toEqual(['Ambiguous','Ambiguous']);
  expect(compare([line],[entry,{...entry,id:'b'}],date,date).results[0]?.status).toBe('Ambiguous');
  expect(compare([line],[{...entry,pending:true}],date,date).results[0]?.status).toBe('Pending');
  expect(compare([line],[{...entry,amount:999}],date,date).results[0]?.status).toBe('Only on statement');
});
it('reads separate debit and credit columns and rejects a mismatched currency', () => {
  const rows = [{Date:'19/01/2026',Narration:line.name,Debit:'9.99',Credit:'',Currency:'USD'}];
  expect(parseLines(rows,'USD','auto',false)).toEqual([line]);
  expect(() => parseLines(rows,'INR','auto',false)).toThrow(/currencies/);
});
it('reserves a manually confirmed match for only one bank row', () => {
  const other = {...line};
  const result = compare([line,other],[entry],date,date,new Map([[line,entry.id]]));
  expect(result.results.map(r => r.status)).toEqual(['Matched','Only on statement']);
});
