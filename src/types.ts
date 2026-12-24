export type AppView =
  | 'home'
  | 'movies'
  | 'series'
  | 'livetv'
  | 'search'
  | 'requests'
  | 'mylist'
  | 'profile'
  | 'admin';

export type AdminTab =
  | 'overview'
  | 'wallet'
  | 'clients'
  | 'media'
  | 'movies'
  | 'banners'
  | 'series'
  | 'livetv'
  | 'categories'
  | 'requests'
  | 'comments'
  | 'settings';

export type AccountStatus = 'pending' | 'approved' | 'blocked';

export type MovieRequestStatus = 'pending' | 'working' | 'added';

export type MovieLabel = string;

export interface PaymentPlan {
  id: string;
  name: string;
  price: number;
  days: number;
}

export type InfoModalType = 'about' | 'contacts' | 'terms' | 'privacy';

export interface LiveTvChannel {
  id: string;
  name: string;
  streamUrl: string;
  category?: string;
  poster?: string;
}

export interface Movie {
  id: string;
  title: string;
  year: string;
  duration?: string;
  rating: string;
  category: string;
  categories?: string[];
  genre?: string;
  genres?: string[];
  badges?: string[];
  sections?: string[];
  country?: string;
  actors?: string;
  label: MovieLabel | string;
  description: string;
  poster: string;
  video: string;
  dataSaverVideo?: string;
  previewVideo?: string;
  createdAt: number;
}

export interface Banner {
  id: string;
  image: string;
  title?: string;
  subText?: string;
  buttonText?: string;
}

export interface Season {
  id: string;
  seriesTitle: string;
  seasonNumber: string;
  poster: string;
  label?: string;
  year?: string;
  duration?: string;
  actors?: string;
  description?: string;
  genre?: string;
  genres?: string[];
  category?: string;
  categories?: string[];
  badges?: string[];
  sections?: string[];
  createdAt?: number;
}

export interface Episode {
  id: string;
  seasonId: string;
  episodeNumber: string;
  title: string;
  video: string;
  dataSaverVideo?: string;
}

export interface Category {
  id: string;
  name: string;
}

export interface Genre {
  id: string;
  name: string;
}

export interface LikeRecord {
  count: number;
  liked: boolean;
}

export interface CommentItem {
  id?: string;
  author: string;
  text: string;
  time: number;
  likesCount?: number;
  likedBy?: string[];
  userKey?: string;
}

export interface MovieRequestItem {
  id: string;
  title: string;
  message: string;
  requesterName: string;
  userKey?: string;
  status: MovieRequestStatus;
  likesCount: number;
  likedBy?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AppNotification {
  id: string;
  type: 'new_release' | 'request_added' | 'coming_soon' | 'system';
  title: string;
  message: string;
  movieId?: string;
  requestId?: string;
  targetUserKey?: string;
  createdAt: number;
}

export interface TopFanEntry {
  userKey: string;
  name: string;
  score: number;
  commentsCount: number;
  downloadsCount: number;
}

export interface WatchProgressEntry {
  mediaKey: string;
  itemId: string;
  kind: 'movie' | 'episode';
  seasonId?: string;
  episodeId?: string;
  episodeNumber?: number;
  title: string;
  poster?: string;
  timeSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface WalletTransaction {
  id: string;
  name?: string;
  phone: string;
  email: string;
  plan: string;
  amount: number;
  method: string;
  status: 'completed' | 'pending' | 'adjustment';
  createdAt: number;
}

export interface UserAccount {
  id: string;
  ref?: string;
  name?: string;
  phone: string;
  email: string;
  password: string;
  role?: 'admin' | 'customer';
  subscribed: boolean;
  plan: string | null;
  pendingPlan?: string | null;
  pendingAmount?: number;
  pendingDays?: number;
  paymentMethod?: string;
  status?: AccountStatus;
  expiry: number;
  createdAt: number;
}

export interface SessionUser {
  id?: string;
  ref?: string;
  name?: string;
  phone: string;
  email: string;
  role: 'admin' | 'customer';
  subscribed: boolean;
  plan: string | null;
  status?: AccountStatus;
  expiry: number;
}

export interface AppSettings {
  appName: string;
  logoUrl?: string;
  r2Endpoint: string;
  r2Links: string[];
  whatsappKey: string;
  socialLinks: string;
  whatsappUrl: string;
  telegramUrl?: string;
  youtubeUrl: string;
  facebookUrl: string;
  tiktokUrl: string;
  genreLine?: string;
  categoryLine?: string;
  countryLine?: string;
  movieTags: string[];
  paymentPlans: PaymentPlan[];
  priceWeekly: number;
  priceMonthly: number;
  priceVip: number;
  priceVvip?: number;
  showPosterLabel: boolean;
  showPosterRating: boolean;
  showPosterSocialBar: boolean;
  showPosterYear: boolean;
  showPosterActors: boolean;
  showPosterDescription: boolean;
}

export interface PaymentRequestRecord {
  id: string;
  ref?: string;
  client_name?: string | null;
  name?: string | null;
  client_phone?: string;
  phone?: string;
  email?: string;
  plan: string;
  amount: number;
  days?: number;
  method?: string;
  payment_method?: string;
  status: AccountStatus;
  expiry?: number | null;
  created_at: string;
}

export interface AppState {
  wallet: number;
  walletTransactions?: WalletTransaction[];
  clients: number;
  users: UserAccount[];
  movies: Movie[];
  banners: Banner[];
  seasons: Season[];
  episodes: Episode[];
  liveTvChannels: LiveTvChannel[];
  categories: Category[];
  genres: Genre[];
  likes: Record<string, LikeRecord>;
  comments: Record<string, CommentItem[]>;
  requests?: MovieRequestItem[];
  notifications?: AppNotification[];
  myListIds?: string[];
  trendingTodayIds?: { id: string; count: number }[];
  downloadCounts?: Record<string, number>;
  topFans?: TopFanEntry[];
  adminEmail: string;
  adminPassword: string;
  currentUser: SessionUser | null;
  isAdminLoggedIn: boolean;
  settings: AppSettings;
}

export interface PendingPlan {
  planName: string;
  amount: number;
  days: number;
}

export interface PlayerMedia {
  title: string;
  videoUrl: string;
  dataSaverVideoUrl?: string;
  description: string;
  fileName: string;
  isLive?: boolean;
  itemId?: string;
  kind?: 'movie' | 'episode';
  seasonId?: string;
  episodeId?: string;
  episodeNumber?: number;
  poster?: string;
}
