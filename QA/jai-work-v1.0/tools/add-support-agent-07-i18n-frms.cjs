/** 补齐 console 五语：客服相关 6 个 key 的 fr / ms（2026-10-05） */
const fs = require('fs');
const C = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/i18n/';
const SETS = {
  'fr.js': [
    "accounts_f_is_support: 'Agent de support (sélectionnable lors de l\\'envoi d\\'un ticket)',",
    "accounts_f_is_support_hint: 'Une fois activé, ce compte apparaît dans la liste des agents côté utilisateur ; s\\'il n\\'y a qu\\'un agent disponible, il est attribué automatiquement et le choix est masqué.',",
    "accounts_f_support_types: 'Types de tickets traités',",
    "accounts_f_support_types_hint: 'Tous les types par défaut. Lorsqu\\'un utilisateur envoie un ticket, seuls les agents traitant ce type sont listés.',",
    "accounts_chip_support: 'Support',",
    "accounts_chip_support_n: 'Support · {n} types',",
  ],
  'ms.js': [
    "accounts_f_is_support: 'Ejen sokongan (boleh dipilih semasa pengguna hantar tiket)',",
    "accounts_f_is_support_hint: 'Apabila dihidupkan, akaun ini muncul dalam senarai ejen di sisi pengguna; jika hanya ada satu ejen, ia diberikan secara automatik dan pilihan disembunyikan.',",
    "accounts_f_support_types: 'Jenis tiket yang diurus',",
    "accounts_f_support_types_hint: 'Semua jenis secara lalai. Apabila pengguna menghantar tiket, hanya ejen yang mengurus jenis itu disenaraikan.',",
    "accounts_chip_support: 'Sokongan',",
    "accounts_chip_support_n: 'Sokongan · {n} jenis',",
  ],
};
for (const [f, lines] of Object.entries(SETS)) {
  const fp = C + f;
  let s = fs.readFileSync(fp, 'utf8');
  if (s.includes('accounts_f_is_support')) { console.log('skip ' + f); continue; }
  const m = s.match(/^(\s*)accounts_f_nick:.*$/m);
  if (!m) { console.log('anchor missing ' + f); continue; }
  s = s.replace(m[0], m[0] + '\n  ' + lines.join('\n  '));
  fs.writeFileSync(fp, s);
  console.log('i18n ' + f);
}
