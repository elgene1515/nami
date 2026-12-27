// Hash routes: #/home (the default), #/wallets, #/transactions?wallet=<id>,
// #/transactions/all?... (every match, 2026-12-26), #/stashes/<id>,
// #/loans/<id>, #/sync, #/settings ...

export interface Route {
  name: 'home' | 'wallets' | 'transactions' | 'transactionsAll' | 'categories' | 'stashes' | 'stash' | 'loans' | 'loan' | 'sync' | 'settings';
  id?: string;
  params: URLSearchParams;
}

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const [a, b] = path.split('/');
  switch (a) {
    case 'transactions':
      return b === 'all' ? { name: 'transactionsAll', params } : { name: 'transactions', params };
    case 'wallets':
    case 'categories':
    case 'sync':
    case 'settings':
      return { name: a, params };
    case 'stashes':
      return b ? { name: 'stash', id: b, params } : { name: 'stashes', params };
    case 'loans':
      return b ? { name: 'loan', id: b, params } : { name: 'loans', params };
    default:
      return { name: 'home', params };
  }
}
