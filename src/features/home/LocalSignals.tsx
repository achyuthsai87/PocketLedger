import { useMemo } from 'react';
import { Link } from 'react-router';
import { useLedger } from '@/app/ledger';
import { rememberView } from '@/app/sessionState';
import { billSuggestions, billLikeIds } from '@/domain/billQuestions';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';

export function LocalSignals(){
  const {state,recurring,settings,today,base,prefs,plans,fmt,categoriesById}=useLedger();
  const {bill,signal}=useMemo(()=>{
    const bills=billSuggestions(state,recurring,today,settings.notBills);
    const {insights}=spendingInsights(state,plans.budgets,today,base,prefs,billLikeIds(recurring,bills));
    return {bill:bills.find(b=>b.currency===base),signal:insights.find(i=>i.kind==='large_expense')??insights[0]};
  },[state,recurring,settings.notBills,today,base,prefs,plans.budgets]);
  if(!bill&&!signal) return null;
  return <section className="card space-y-2">
    <h2 className="font-semibold">Worth a look</h2>
    {bill && <Link className="block py-2" to="/recurring">{bill.name} · {fmt.money(bill.amountMinor,base)} may repeat monthly. <b className="text-accent">Review bill ›</b></Link>}
    {signal && <Link className="block py-2" to="/analytics" onClick={()=>{rememberView('analytics.view','insights');rememberView('analytics.currency',base);}}>
      {describeInsight(signal,{money:(v,c)=>fmt.money(v,c),categoryName:id=>categoriesById.get(id)?.name??'Category'})} <b className="text-accent">Insights ›</b>
    </Link>}
  </section>;
}
