# Ladybug Error Buddy

Jab kisi page pe JS error aaye, ek 3D ladybug screen pe aa jaata hai.

## Load karna
1. `chrome://extensions` kholo
2. Developer mode ON
3. Load unpacked -> is folder ko select karo (`dist/` already built hai)

## Rebuild (code edit karne ke baad)
    npm install
    npm run build

## Test
Kisi bhi page ke console me: `setTimeout(() => { throw new Error("test") })`

## Credit / License
Ladybug 3D by Naveen Meena - https://arteffects.inaveenmeena.com/ladybug/
Personal, non-commercial use free hai. Commercial/publish se pehle permission: craftedbynaveen@gmail.com
