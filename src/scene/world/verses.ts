/** King James Version (public domain) verses the village priest speaks when clicked. */
export const VERSES: string[] = [
  "\"The Lord is my shepherd; I shall not want.\" - Psalm 23:1",
  "\"Yea, though I walk through the valley of the shadow of death, I will fear no evil: for thou art with me.\" - Psalm 23:4",
  "\"In the beginning God created the heaven and the earth.\" - Genesis 1:1",
  "\"For God so loved the world, that he gave his only begotten Son.\" - John 3:16",
  "\"Trust in the Lord with all thine heart; and lean not unto thine own understanding.\" - Proverbs 3:5",
  "\"A soft answer turneth away wrath: but grievous words stir up anger.\" - Proverbs 15:1",
  "\"A merry heart doeth good like a medicine.\" - Proverbs 17:22",
  "\"Pride goeth before destruction, and an haughty spirit before a fall.\" - Proverbs 16:18",
  "\"Better is a little with the fear of the Lord than great treasure and trouble therewith.\" - Proverbs 15:16",
  "\"A good name is rather to be chosen than great riches.\" - Proverbs 22:1",
  "\"Iron sharpeneth iron; so a man sharpeneth the countenance of his friend.\" - Proverbs 27:17",
  "\"To every thing there is a season, and a time to every purpose under the heaven.\" - Ecclesiastes 3:1",
  "\"Two are better than one; because they have a good reward for their labour.\" - Ecclesiastes 4:9",
  "\"Thy word is a lamp unto my feet, and a light unto my path.\" - Psalm 119:105",
  "\"I will lift up mine eyes unto the hills, from whence cometh my help.\" - Psalm 121:1",
  "\"Be still, and know that I am God.\" - Psalm 46:10",
  "\"This is the day which the Lord hath made; we will rejoice and be glad in it.\" - Psalm 118:24",
  "\"O give thanks unto the Lord; for he is good: for his mercy endureth for ever.\" - Psalm 107:1",
  "\"The heavens declare the glory of God; and the firmament sheweth his handywork.\" - Psalm 19:1",
  "\"Behold, how good and how pleasant it is for brethren to dwell together in unity!\" - Psalm 133:1",
  "\"Create in me a clean heart, O God; and renew a right spirit within me.\" - Psalm 51:10",
  "\"Weeping may endure for a night, but joy cometh in the morning.\" - Psalm 30:5",
  "\"Make a joyful noise unto the Lord, all ye lands.\" - Psalm 100:1",
  "\"They that sow in tears shall reap in joy.\" - Psalm 126:5",
  "\"Love thy neighbour as thyself.\" - Mark 12:31",
  "\"Blessed are the meek: for they shall inherit the earth.\" - Matthew 5:5",
  "\"Blessed are the peacemakers: for they shall be called the children of God.\" - Matthew 5:9",
  "\"Let your light so shine before men, that they may see your good works.\" - Matthew 5:16",
  "\"Ask, and it shall be given you; seek, and ye shall find; knock, and it shall be opened unto you.\" - Matthew 7:7",
  "\"Come unto me, all ye that labour and are heavy laden, and I will give you rest.\" - Matthew 11:28",
  "\"Consider the lilies of the field, how they grow; they toil not, neither do they spin.\" - Matthew 6:28",
  "\"It is more blessed to give than to receive.\" - Acts 20:35",
  "\"Charity suffereth long, and is kind; charity envieth not.\" - 1 Corinthians 13:4",
  "\"And now abideth faith, hope, charity, these three; but the greatest of these is charity.\" - 1 Corinthians 13:13",
  "\"Be kind one to another, tenderhearted, forgiving one another.\" - Ephesians 4:32",
  "\"I can do all things through Christ which strengtheneth me.\" - Philippians 4:13",
  "\"Rejoice in the Lord alway: and again I say, Rejoice.\" - Philippians 4:4",
  "\"Now faith is the substance of things hoped for, the evidence of things not seen.\" - Hebrews 11:1",
  "\"Be not forgetful to entertain strangers: for thereby some have entertained angels unawares.\" - Hebrews 13:2",
  "\"They that wait upon the Lord shall renew their strength; they shall mount up with wings as eagles.\" - Isaiah 40:31",
  "\"He hath shewed thee, O man, what is good; and what doth the Lord require of thee, but to do justly, and to love mercy?\" - Micah 6:8",
  "\"Thou wilt keep him in perfect peace, whose mind is stayed on thee.\" - Isaiah 26:3",
];

export const STORM_VERSES: string[] = [
  "\"The voice of the Lord is upon the waters: the God of glory thundereth.\" - Psalm 29:3",
  "\"And he arose, and rebuked the wind, and said unto the sea, Peace, be still. And the wind ceased.\" - Mark 4:39",
  "\"He maketh the storm a calm, so that the waves thereof are still.\" - Psalm 107:29",
  "\"God thundereth marvellously with his voice; great things doeth he, which we cannot comprehend.\" - Job 37:5",
  "\"He causeth the vapours to ascend from the ends of the earth; he maketh lightnings for the rain.\" - Psalm 135:7",
  "\"Thou visitest the earth, and waterest it: thou greatly enrichest it with the river of God.\" - Psalm 65:9",
  "\"He sendeth rain on the just and on the unjust.\" - Matthew 5:45",
];

export const BATTLE_VERSES: string[] = [
  "\"The Lord is my light and my salvation; whom shall I fear?\" - Psalm 27:1",
  "\"God is our refuge and strength, a very present help in trouble.\" - Psalm 46:1",
  "\"Be strong and of a good courage; be not afraid, neither be thou dismayed.\" - Joshua 1:9",
  "\"A thousand shall fall at thy side, and ten thousand at thy right hand; but it shall not come nigh thee.\" - Psalm 91:7",
  "\"He shall cover thee with his feathers, and under his wings shalt thou trust.\" - Psalm 91:4",
  "\"If God be for us, who can be against us?\" - Romans 8:31",
  "\"The Lord is my rock, and my fortress, and my deliverer.\" - Psalm 18:2",
];

export function pickVerse(random: () => number, context: { raining: boolean; underAttack: boolean }, last?: string): string {
  const special = [context.raining ? STORM_VERSES : null, context.underAttack ? BATTLE_VERSES : null].filter((pool): pool is string[] => pool !== null);
  const pool = special.length && random() < 0.5 ? special[Math.min(special.length - 1, Math.floor(random() * special.length))] : VERSES;
  const options = pool.filter((verse) => verse !== last);
  const list = options.length ? options : VERSES.filter((verse) => verse !== last);
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}
