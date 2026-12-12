// 60 FAKE students around the institute in Andijan, for testing. npm run demo-csv, then import the file.
const F = ["Aziz","Dilnoza","Jasur","Malika","Sardor","Nodira","Bekzod","Zarina","Otabek","Shahlo","Javohir","Madina","Sherzod","Gulnora","Doniyor","Feruza","Islom","Kamola","Rustam","Laylo"];
const L = ["Karimov","Yusupov","Rahimov","Tursunov","Aliyev","Qodirov","Ergashev","Nazarov","Mirzayev","Saidov","Xolmatov","Abdullayev","Usmonov","Islomov"];
const S = ["Bobur shoh","Bahor","Qizil Sharq","M. Jalil","Navoiy","Sarbontepa","Cho'lpon","Mustaqillik","Fitrat","Oltinko'l","Chinor"];
const G = ["TL-21","TL-22","AT-21","AT-23","EE-22","KI-21"];
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const pick = (a) => a[Math.floor(rnd() * a.length)];
const c = [40.7836, 72.3445];
console.log("﻿student_no,full_name,group_name,phone,address,lat,lon,notes");
for (let i = 1; i <= 60; i++) {
  const r = 150 + rnd() * 4350, a = rnd() * 2 * Math.PI;
  const lat = c[0] + r * Math.cos(a) / 111320, lon = c[1] + r * Math.sin(a) / (111320 * Math.cos(c[0] * Math.PI / 180));
  const first = pick(F), female = /a$|z$|o$/.test(first) && !["Aziz","Bekzod","Otabek","Javohir","Doniyor"].includes(first);
  console.log([`DEMO-${String(i).padStart(3,"0")}`, `${pick(L)}${female ? "a" : ""} ${first} (demo)`, pick(G),
    `+998 90 000 ${String(i).padStart(2,"0")} ${10 + Math.floor(rnd()*89)}`, `"${pick(S)} ko'chasi, ${1 + Math.floor(rnd()*120)}"`,
    lat.toFixed(6), lon.toFixed(6), "Fake record for testing"].join(","));
}
