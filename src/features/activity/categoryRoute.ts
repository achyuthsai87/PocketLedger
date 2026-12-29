import {rememberView} from '@/app/sessionState';

export function showCategory(categoryId:string,currency:string,from:string,to:string) {
  for (const key of ['accountId','q','min','max','tag','frequency','review','weekdays','extraCategories','merchant'])
    rememberView('activity.'+key,'');
  for (const [key,value] of Object.entries({type:'all',from,to,currency,categoryId}))
    rememberView('activity.'+key,value);
}
