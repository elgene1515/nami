// Hash routes: #/home (the default), #/wallets, #/transactions?wallet=<id>,
// #/transactions/all?... (every match, 2026-12-26), #/stashes/<id>,
// #/loans/<id>, #/loans/person/<lent|borrowed>/<name> (a person's loans,
// 2026-12-28), #/sync, #/settings ...

export interface Route {
  name: 'home' | 'wallets' | 'transactions' | 'transactionsAll' | 'categories' | 'stashes' | 'stash' | 'loans' | 'loan' | 'loanPerson' | 'sync' | 'settings';
  /** the record's id; for loanPerson the person's name */
  id?: string;
  /** loanPerson only: the side of the person's loans */
  direction?: 'lent' | 'borrowed';
  params: URLSearchParams;
}

/** A person's page: their loans on one side (the name is encoded, so a "/" or "?" in it stays part of the name). */
export const loanPersonHref = (direction: 'lent' | 'borrowed', name: string): string => `#/loans/person/${direction}/${encodeURIComponent(name)}`;

/** A person's name from the address, or null when it is missing or not a valid encoding. */
function personName(encoded: string | undefined): string | null {
  if (!encoded) return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const [a, b, c, d] = path.split('/');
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
    case 'loans': {
      if (b === 'person') {
        // A loan id is a UUID, never "person". A wrong side or name opens the Loans list.
        const name = personName(d);
        return (c === 'lent' || c === 'borrowed') && name ? { name: 'loanPerson', id: name, direction: c, params } : { name: 'loans', params };
      }
      return b ? { name: 'loan', id: b, params } : { name: 'loans', params };
    }
    default:
      return { name: 'home', params };
  }
}
