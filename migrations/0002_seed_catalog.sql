-- Migration 0002: Seed initial movies, series, banners, social likes, and site settings into vjemmadb
-- All movie and series posters resolve from static /posters/* assets in public/posters/.

INSERT OR IGNORE INTO movies (id, data, created_at, updated_at) VALUES (
  'grace-abounding',
  '{"id":"grace-abounding","title":"Grace Abounding","year":"2023","duration":"2h 43m","rating":"","category":"christian-movies","categories":["christian-movies"],"genre":"Drama","genres":["Drama"],"actors":"","label":"VIP","description":"Grace Abounding — translated by VJ Emma. A gripping story full of twists, courage and emotion that will keep you watching until the very end.","poster":"/posters/grace-abounding.jpg","posterUrl":"/posters/grace-abounding.jpg","video":"https://vjemma-upload.piwantonny.workers.dev/a0b1fc81-d813-4e9f-a4ae-b1bbeb7853ea-RING-OF-FIRE-EP22-VJ-EMMA.mkv","videoUrl":"https://vjemma-upload.piwantonny.workers.dev/a0b1fc81-d813-4e9f-a4ae-b1bbeb7853ea-RING-OF-FIRE-EP22-VJ-EMMA.mkv","createdAt":1792887428948}',
  datetime('now'),
  datetime('now')
);

INSERT OR IGNORE INTO movies (id, data, created_at, updated_at) VALUES (
  'blood-river',
  '{"id":"blood-river","title":"BLOOD RIVER","year":"2026","duration":"","rating":"","category":"drama","categories":["drama"],"genre":"Action, Adventure","genres":["Action","Adventure"],"actors":"","label":"VIP","description":"","poster":"/posters/blood-river.jpg","posterUrl":"/posters/blood-river.jpg","video":"","videoUrl":"","createdAt":1794087302330}',
  datetime('now'),
  datetime('now')
);

INSERT OR IGNORE INTO movies (id, data, created_at, updated_at) VALUES (
  'god-of-war',
  '{"id":"god-of-war","title":"GOD OF WAR  4","year":"2026","duration":"","rating":"","category":"movies","categories":["movies"],"genre":"movies","genres":["movies"],"actors":"","label":"VIP","description":"God of War (also known as Musin or Warrior K) is a 2012 South Korean historical drama series that aired on MBC from February 11 to September 15, 2012, spanning 56 episodes","poster":"/posters/god-of-war.jpg","posterUrl":"/posters/god-of-war.jpg","video":"https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/GOD%20OF%20WAR%20EP21%20VJ%20EMMA.mp4","videoUrl":"https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/GOD%20OF%20WAR%20EP21%20VJ%20EMMA.mp4","createdAt":1794088600950}',
  datetime('now'),
  datetime('now')
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (
  'series_v1',
  '{"seasons":[{"id":"w5v1kk2j7368","seriesTitle":"immortal world","seasonNumber":"1","label":"VIP","genre":"Action, Adventure, Series","genres":["Action","Adventure","Series"],"category":"animation","categories":["animation"],"year":"2024","duration":"23 mins","actors":"","description":"The story follows Xiao Chen, an ordinary young mortal who gets abruptly pulled into the mysterious and dangerous World of Immortals after an immortal figure shatters space-time and severs his ties to the mortal realm. While trying to escape the pursuit of figures like the Royal Heavenly Maiden Zhao Lin''er, he lands on the perilous Dragon Island and begins a brutal path of cultivation and survival","poster":"/posters/immortal-world.webp"}],"episodes":[{"id":"ab219b7m76oa","seasonId":"w5v1kk2j7368","episodeNumber":"1","title":"immortal world 1","video":"https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev/GOD%20OF%20WAR%20EP21%20VJ%20EMMA.mp4"}]}',
  datetime('now')
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (
  'media_v1',
  '{"banners":[{"id":"ban_1795428468428","image":"/posters/banner-true-luo.jpg","title":"VJEMMA TRUE LUO","subText":"WOD  LUO","buttonText":"TOUGH GUY"}],"liveTvChannels":[]}',
  datetime('now')
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (
  'settings_v1',
  '{"appName":"VJ EMMA - TRUE LIGHT PRODUCTION","whatsappUrl":"https://wa.me/256776043203","youtubeUrl":"https://youtube.com/@vjemmaofficial","facebookUrl":"","tiktokUrl":"https://www.tiktok.com/@vjemmaoffical","socialLinks":"","genreLine":"Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Kids, Musical, Mystery, Romance, Sci-Fi, Sport, Thriller, War, Western, Nollywood, Bollywood, Hollywood, Ugandan Movies, VJ Translated, Korean Drama, Chinese Drama, Turkish Series, Indian Series, Anime","categoryLine":"New Releases, Trending Now, Top Rated, Most Watched, VJ Emma Exclusive, Action Movies, Comedy Movies, Horror Movies, Series & Seasons, Live TV, Coming Soon, VIP Only","paymentPlans":[{"id":"plan_weekly","name":"Weekly","price":5000,"days":7},{"id":"plan_monthly","name":"Monthly","price":15000,"days":30},{"id":"plan_vip","name":"VIP","price":30000,"days":30}],"priceWeekly":5000,"priceMonthly":15000,"priceVip":30000,"showPosterLabel":true,"showPosterRating":true,"showPosterSocialBar":true,"showPosterYear":true,"showPosterActors":true,"showPosterDescription":true,"r2Endpoint":"https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev","r2Links":["https://pub-479958c54a6249db913bbfa5a6ebb275.r2.dev","","","",""]}',
  datetime('now')
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (
  'social_v1',
  '{"likes":{"grace-abounding":{"liked":true,"count":1},"god-of-war":{"liked":true,"count":1},"w5v1kk2j7368":{"liked":true,"count":1},"blood-river":{"liked":true,"count":1}},"comments":{}}',
  datetime('now')
);

INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (
  'catalog_seed_v1',
  '{"seeded":true,"version":1}',
  datetime('now')
);
