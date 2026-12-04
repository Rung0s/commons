import next from 'eslint-config-next';
// set-state-in-effect: the flagged effects intentionally set client-only state after hydration (clock, session flags, ids).
export default [...next, { ignores: ['.next/**', '.data/**', 'node_modules/**'] }, { rules: { 'react-hooks/set-state-in-effect': 'off' } }];
