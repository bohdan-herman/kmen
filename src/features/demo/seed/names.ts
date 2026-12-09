/**
 * Common Czech first names and surnames, combined at random (docs/04 §3), and
 * invented company words. No real person or company is meant; combinations
 * that happen to exist are coincidence, and companies carry no IČO.
 */
export const FIRST_NAMES_FEMALE = [
  "Jana", "Petra", "Lenka", "Hana", "Lucie", "Kateřina", "Věra", "Ludmila", "Žofie", "Daniela", "Marie", "Zdeňka", "Šárka", "Radka", "Ivana",
] as const;

export const FIRST_NAMES_MALE = [
  "Tomáš", "Ondřej", "Pavel", "Jiří", "Tadeáš", "Bohumil", "Radek", "Ivo", "Martin", "Lukáš", "Jaroslav", "Zdeněk", "Miloš", "Petr", "Vojtěch",
] as const;

/** [male, female] forms. */
export const SURNAMES = [
  ["Novák", "Nováková"], ["Dvořák", "Dvořáková"], ["Kučera", "Kučerová"], ["Řezníček", "Řezníčková"], ["Šťastný", "Šťastná"],
  ["Ďuriš", "Ďurišová"], ["Bartoš", "Bartošová"], ["Jelínek", "Jelínková"], ["Horáček", "Horáčková"], ["Klíma", "Klímová"],
  ["Fiala", "Fialová"], ["Krejčí", "Krejčí"], ["Marek", "Marková"], ["Svoboda", "Svobodová"], ["Horák", "Horáková"],
  ["Černý", "Černá"], ["Pokorný", "Pokorná"], ["Zelenka", "Zelenková"], ["Růžička", "Růžičková"], ["Beneš", "Benešová"],
] as const;

export const COMPANY_WORDS = [
  "Javorník", "Strojmont", "Agrobor", "Pekařství U Mlýna", "Dřevotvar", "Elektrospoj", "Kamenolom Hůrka", "Truhlářství Bříza",
  "Autodoprava Vlček", "Zahradnictví Lípa", "Stavby Hradec", "Rybářství Olšina",
] as const;

export const COMPANY_FORMS = ["s.r.o.", "a.s."] as const;

/** Czech number plates for fleet lines (`1AB 2345`). */
export const PLATE_LETTERS = ["A", "B", "C", "E", "H", "J", "K", "L", "M", "P", "S", "T", "U", "Z"] as const;
