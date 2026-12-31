// Funny, proud, and educational Tanzanian, East African, and Sub-Saharan African history quotes
// displayed at the end of every Bao match (Victory, Defeat, and Draw).
// 100% offline, zero external API calls, non-repeating session shuffle bag.

export const HISTORY_QUOTES = Object.freeze({
    defeat: Object.freeze([
        {
            text: 'Defeat! Just like Chief Mkwawa of the Hehe, who was defeated by the Germans in 1898 after years of fierce resistance, your cause will eventually succeed. Try again!',
            region: 'Tanzania',
            figure: 'Chief Mkwawa',
            era: '1891–1898',
        },
        {
            text: 'Chin up — at least you lasted longer than the 1896 Anglo-Zanzibar War, which wrapped up in a world-record 38 minutes! Reset the seeds and run it back.',
            region: 'Tanzania',
            figure: 'Anglo-Zanzibar War',
            era: 'August 27, 1896',
        },
        {
            text: 'Bruised but unbroken! Like Tanzanian marathon legend John Stephen Akhwari at the 1968 Olympics — "My country did not send me 5,000 miles to start the race; they sent me to finish it." Respect for playing to the last seed!',
            region: 'Tanzania',
            figure: 'John Stephen Akhwari',
            era: '1968 Olympics',
        },
        {
            text: 'Turns out no sacred maji can save an unguarded inner row — just like the 1905 Maji Maji uprising sparked by Kinjeketile Ngwale, this setback only unites your resolve for the comeback.',
            region: 'Tanzania',
            figure: 'Kinjeketile Ngwale & Maji Maji',
            era: '1905–1907',
        },
        {
            text: 'You went down swinging like Chief Isike of Tabora in 1893, who refused to surrender his fortified boma to German forces. Next round, blow up their inner row instead!',
            region: 'Tanzania',
            figure: 'Chief Isike of Unyanyembe',
            era: '1893',
        },
        {
            text: 'A tough climb on the slopes — like Mangi Meli of the Chagga defending Mount Kilimanjaro in the 1890s, legends never lose their dignity in a hard fight. Rematch!',
            region: 'Tanzania',
            figure: 'Mangi Meli of Moshi',
            era: '1890s',
        },
        {
            text: 'Like Abushiri bin Salim al-Harthi leading the 1888 Pangani coastal revolt, this campaign hit a setback — but Swahili Coast strategy always rises with the next tide.',
            region: 'Tanzania',
            figure: 'Abushiri Revolt',
            era: '1888–1889',
        },
        {
            text: 'Humans have been walking in northern Tanzania since the Laetoli footprints 3.6 million years ago, and we still walk straight into capture traps at Olduvai. Evolution takes practice — play again!',
            region: 'Tanzania',
            figure: 'Olduvai Gorge & Laetoli',
            era: '3.6M Years Ago',
        },
        {
            text: 'Even colonial exile could not keep Mekatilili wa Menza down — she escaped detention and walked hundreds of kilometers back to rally the Giriama people. One Bao loss definitely will not stop you!',
            region: 'Kenya',
            figure: 'Mekatilili wa Menza',
            era: '1913',
        },
        {
            text: 'Caught in an ambush! Even Nandi leader Koitalel arap Samoei held off the colonial railway for a full decade before a fake truce trapped him. Watch those inner-row traps next game!',
            region: 'Kenya',
            figure: 'Koitalel arap Samoei',
            era: '1890–1905',
        },
        {
            text: 'Like Mau Mau field strategist Dedan Kimathi operating deep in the Aberdare forests, your tactics had heart even when outnumbered. Regroup and strike back!',
            region: 'Kenya',
            figure: 'Dedan Kimathi',
            era: '1950s',
        },
        {
            text: 'Like Omukama Kabalega of Bunyoro — who modernized his army and resisted British expansion for years — even the boldest tacticians live to fight another day.',
            region: 'Uganda',
            figure: 'Omukama Kabalega',
            era: '1870–1899',
        },
        {
            text: 'A royal plot twist! Like Kabaka Mwanga II fighting to guard Buganda\'s sovereignty in turbulent times, your kingdom took a hit — time to reclaim the board.',
            region: 'Uganda',
            figure: 'Kabaka Mwanga II',
            era: 'Late 1800s',
        },
        {
            text: 'No surrender! Like Queen Mother Yaa Asantewaa rallying the Ashanti in 1900 to defend the Golden Stool, hold your head high and guard your Nyumba next round!',
            region: 'Ghana',
            figure: 'Yaa Asantewaa',
            era: '1900',
        },
        {
            text: '"My bones shall rise again!" Like Mbuya Nehanda inspiring future generations after the 1898 Chimurenga, this defeat is only the prologue to your comeback.',
            region: 'Zimbabwe',
            figure: 'Mbuya Nehanda',
            era: '1898',
        },
        {
            text: 'Tactical retreat! Like Mandinka strategist Samori Touré relocating his entire Wassoulou Empire eastward to keep fighting, lose this battle to win the next war.',
            region: 'West Africa',
            figure: 'Samori Touré',
            era: '1880s–1898',
        },
        {
            text: 'History remembers the bold! Like Patrice Lumumba standing tall for Congolese sovereignty in 1960, today went to your rival — but your fighting spirit plays on.',
            region: 'DR Congo',
            figure: 'Patrice Lumumba',
            era: '1960',
        },
        {
            text: 'Even the mighty Songhai Empire — larger than Western Europe under Askia the Great — eventually got outflanked in 1591. Dust off your strategy books and go again!',
            region: 'West Africa',
            figure: 'Songhai Empire',
            era: '1464–1591',
        },
        {
            text: 'A rough day at court, just like King Sundiata Keita\'s early exile before he returned as the Lion of Mali to build an empire. Your comeback arc starts next tap!',
            region: 'Mali',
            figure: 'Sundiata Keita',
            era: '13th Century',
        },
        {
            text: 'Even the ancient Kingdom of Aksum had monsoon seasons when trade ships stayed in port. Weather this loss, reload your pits, and sail back out!',
            region: 'Ethiopia & Eritrea',
            figure: 'Kingdom of Aksum',
            era: '100–940 CE',
        },
    ]),

    victory: Object.freeze([
        {
            text: 'Tactical ambush! Just like Chief Mkwawa outmaneuvering invading German columns at the 1891 Battle of Lugalo in Iringa, your opponent never saw that capture chain coming!',
            region: 'Tanzania',
            figure: 'Battle of Lugalo',
            era: '1891',
        },
        {
            text: 'Rich as medieval Kilwa Kisiwani! Explorer Ibn Battuta praised Kilwa as one of the finest cities on Earth — and your seed economy just minted its own golden era.',
            region: 'Tanzania',
            figure: 'Kilwa Sultanate',
            era: '12th–15th Century',
        },
        {
            text: 'Master of the caravan routes! Like Chief Mirambo of the Nyamwezi controlling trade from Lake Tanganyika to the coast, you owned every lane on this board.',
            region: 'Tanzania',
            figure: 'Chief Mirambo',
            era: '1840–1884',
        },
        {
            text: 'Pure Mwalimu energy! Like Julius Nyerere guiding Tanganyika peacefully to independence in 1961, you taught a masterclass in patience — except you kept all the seeds.',
            region: 'Tanzania',
            figure: 'Mwalimu Julius Nyerere',
            era: '1961',
        },
        {
            text: 'Unstoppable grassroots mobilization! Like Bibi Titi Mohammed rallying tens of thousands across Tanganyika for TANU, you got every single seed on this board working together.',
            region: 'Tanzania',
            figure: 'Bibi Titi Mohammed',
            era: '1950s–1960s',
        },
        {
            text: 'Encore! Like Siti binti Saad — Zanzibar\'s "Queen of Taarab" who became the first East African artist recorded on gramophone — that winning melody belongs on vinyl.',
            region: 'Tanzania',
            figure: 'Siti binti Saad',
            era: '1880–1950',
        },
        {
            text: 'Gun-to-tape dominance! Like Tanzania\'s Filbert Bayi shattering the 1,500m world record in 1974 by leading from the very first lap, you controlled this board wire to wire.',
            region: 'Tanzania',
            figure: 'Filbert Bayi',
            era: '1974',
        },
        {
            text: 'Quicker than the 38-minute Anglo-Zanzibar War of 1896 — the shortest war in recorded history! Total Swahili Coast domination.',
            region: 'Tanzania',
            figure: 'Anglo-Zanzibar War',
            era: '1896',
        },
        {
            text: 'Seeds everywhere! Like Nobel Peace Prize laureate Wangari Maathai\'s Green Belt Movement planting millions of trees across Africa, your planting strategy overwhelmed the whole board.',
            region: 'Kenya',
            figure: 'Wangari Maathai',
            era: '2004 Nobel Prize',
        },
        {
            text: 'Rare and majestic! Just like the 1414 giraffe from coastal Malindi that stunned the Ming Emperor\'s court in China as a mythical qilin, nobody expected moves that legendary.',
            region: 'Kenya & Swahili Coast',
            figure: 'Malindi Giraffe & Zheng He',
            era: '1414',
        },
        {
            text: 'Worthy of a Swahili epic! Like the legendary coastal warrior-poet Fumo Liyongo, your winning sequence deserves a song of its own.',
            region: 'Swahili Coast',
            figure: 'Fumo Liyongo',
            era: 'Swahili Oral Tradition',
        },
        {
            text: 'Historic triumph! Like Emperor Menelik II and Empress Taytu Betul decisively defeating the Italian invasion at the Battle of Adwa in 1896, you proved your territory is unconquerable!',
            region: 'Ethiopia',
            figure: 'Battle of Adwa',
            era: 'March 1, 1896',
        },
        {
            text: 'Made it look effortless! Like Ethiopia\'s Abebe Bikila winning the 1960 Rome Olympic marathon completely barefoot, you outran your opponent without breaking a sweat.',
            region: 'Ethiopia',
            figure: 'Abebe Bikila',
            era: '1960 Olympics',
        },
        {
            text: 'Royalty on the board! 17th-century Kuba King Shamba Bolongongo loved mancala so much he had his royal ndop statue carved beside a game board — he would demand a rematch right now.',
            region: 'DR Congo',
            figure: 'King Shamba Bolongongo',
            era: '17th Century',
        },
        {
            text: 'Easy there — you just stacked so many seeds you might crash Cairo\'s gold market like Emperor Mansa Musa on his legendary 1324 pilgrimage from Mali!',
            region: 'Mali Empire',
            figure: 'Mansa Musa',
            era: '1324',
        },
        {
            text: 'Pure Sankore University brainpower! With multi-lap calculations worthy of medieval Timbuktu\'s finest scholars, you solved the whole board.',
            region: 'Mali',
            figure: 'Timbuktu & Sankore University',
            era: '14th–16th Century',
        },
        {
            text: 'Built without mortar and still standing! Like the towering dry-stone granite walls of Great Zimbabwe, your defense was completely unbreakable.',
            region: 'Zimbabwe',
            figure: 'Great Zimbabwe',
            era: '11th–15th Century',
        },
        {
            text: 'Ultimate power move! Like Queen Nzinga in 1622 Luanda refusing a floor mat so she could meet the Portuguese governor eye-to-eye, you refused to be outplayed.',
            region: 'Angola',
            figure: 'Queen Nzinga',
            era: '1622',
        },
        {
            text: 'Textbook "buffalo horns" encirclement! Like Shaka Zulu revolutionizing southern African tactics in the 1820s, you closed in from both flanks and sealed the win.',
            region: 'South Africa',
            figure: 'Shaka Zulu',
            era: '1816–1828',
        },
        {
            text: 'Fortress secured! Like 16th-century warrior Queen Amina fortifying Zazzau with monumental walls, nobody was breaching your side of the board today.',
            region: 'Nigeria',
            figure: 'Queen Amina of Zazzau',
            era: '16th Century',
        },
        {
            text: 'Self-reliant excellence! Like Thomas Sankara renaming Upper Volta to Burkina Faso — "Land of Upright Men" — you needed zero handouts and earned every single seed.',
            region: 'Burkina Faso',
            figure: 'Thomas Sankara',
            era: '1983–1987',
        },
        {
            text: 'Crafted like a Benin Bronze and fortified like the ancient Walls of Benin — that victory belongs in a museum!',
            region: 'Nigeria',
            figure: 'Kingdom of Benin',
            era: '13th–16th Century',
        },
    ]),

    draw: Object.freeze([
        {
            text: 'True Ujamaa diplomacy! Like Julius Nyerere and Abeid Karume signing the 1964 Act of Union between Tanganyika and Zanzibar, both sides walk away united.',
            region: 'Tanzania',
            figure: 'Tanganyika & Zanzibar Union',
            era: 'April 26, 1964',
        },
        {
            text: 'A peace treaty worthy of Kandake Queen Amanirenas of Kush negotiating favorable terms with Roman Emperor Augustus — fierce equals, zero surrender.',
            region: 'Sudan (Kush)',
            figure: 'Queen Amanirenas',
            era: '1st Century BCE',
        },
        {
            text: 'In the spirit of Kuba\'s King Shamba Bolongongo — Central Africa\'s 17th-century "King of Peace" who championed mancala over war — a noble and well-earned draw!',
            region: 'DR Congo',
            figure: 'King Shamba Bolongongo',
            era: '17th Century',
        },
        {
            text: 'Masterful diplomacy! Like King Moshoeshoe I defending Thaba Bosiu and securing Lesotho\'s sovereignty through wisdom over reckless battle, both players held their ground.',
            region: 'Lesotho',
            figure: 'King Moshoeshoe I',
            era: '1822–1870',
        },
        {
            text: 'Balanced like monsoon winds on the Swahili Coast — Kaskazi blows south, Kusi blows north, and neither side gives an inch on this board!',
            region: 'East African Coast',
            figure: 'Indian Ocean Monsoon Trade',
            era: 'Centuries of Navigation',
        },
        {
            text: 'Neither empire blinked! Just like medieval Kilwa merchants trading coastal textiles for interior gold, both sides left the table with fair value.',
            region: 'Tanzania',
            figure: 'Kilwa Trade Network',
            era: '13th–15th Century',
        },
        {
            text: 'A scholarly stalemate worthy of a debate at Timbuktu\'s Sankore University — sharp moves on both sides, ready for a tiebreaker!',
            region: 'Mali',
            figure: 'Scholars of Timbuktu',
            era: '15th Century',
        },
        {
            text: 'As solid as the dry-stone walls of Great Zimbabwe — neither player could crack the other\'s fortress. Run a rematch to settle it!',
            region: 'Zimbabwe',
            figure: 'Great Zimbabwe',
            era: '11th–15th Century',
        },
    ]),
});

// Session-scoped shuffle bags so players never see the same quote twice until every quote in that bucket plays.
const shuffleBags = {
    victory: [],
    defeat: [],
    draw: [],
};

function refillBag(bucket) {
    const list = HISTORY_QUOTES[bucket] || HISTORY_QUOTES.victory;
    const indices = list.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    shuffleBags[bucket] = indices;
}

/**
 * Picks a non-repeating educational & humorous African history quote for a match outcome.
 * @param {'victory'|'defeat'|'draw'} outcome
 * @returns {{ text: string, region: string, figure: string, era: string }}
 */
export function pickHistoryQuote(outcome = 'victory') {
    const bucket = HISTORY_QUOTES[outcome] ? outcome : 'victory';
    if (shuffleBags[bucket].length === 0) {
        refillBag(bucket);
    }
    const idx = shuffleBags[bucket].pop();
    return HISTORY_QUOTES[bucket][idx];
}
