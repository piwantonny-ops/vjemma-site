import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  Film,
  Heart,
  Link2,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  adminDeleteCommentApi,
  adminDeleteMovieRequestApi,
  adminUpdateMovieRequestApi,
  fetchAdminIntegrations,
  fetchMovieRequestsApi,
  saveGosentePaySettings,
  saveInstaPaySettings,
  saveR2S3Settings,
  testGosentePaySettings,
  testInstaPaySettings,
  testR2S3Settings,
  triggerAdminCheckUpdates,
  updateAdminPassword,
} from '../apiClient';
import { checkForAppBuildUpdate, clearOldCachesAndCheckUpdates } from '../cacheSync';
import {
  formatBytesShort,
  formatUploadProgressBanner,
  getResumableUploadInfo,
  uploadLargeFile,
} from '../r2Upload';
import {
  compressVideoIfBeneficial,
  getSavedCompressionPreset,
  saveCompressionPreset,
  VIDEO_COMPRESSION_PRESETS,
  type VideoCompressionPreset,
} from '../videoCompress';
import {
  BRAND_LOGO_URL,
  CATEGORY_GROUPS,
  DEFAULT_CATEGORIES_LIST,
  DEFAULT_CATEGORY_LINE,
  DEFAULT_COUNTRIES_LIST,
  DEFAULT_COUNTRY_LINE,
  DEFAULT_GENRE_LINE,
  getEffectivePosterBadges,
  LOCKED_ADMIN_EMAIL,
  normalizeSocialUrl,
  parseCategoryLine,
  parseCountryLine,
  parseGenreLine,
  parseMovieGenres,
  resolveMediaUrl,
  sanitizeAssetUrl,
  useResolvedMedia,
  WHATSAPP_NUMBERS,
} from '../storage';
import {
  BadgeCheckboxGroup,
  PosterCornerBadges,
  SearchableMultiSelect,
  SectionPlacementGroup,
} from './CatalogPickers';
import type { AdminTab, AppState, Episode, MovieRequestStatus } from '../types';

interface AdminPanelProps {
  state: AppState;
  updateState: (
    updater: (prev: AppState) => AppState
  ) => Promise<{ ok: boolean; error?: string }> | void;
  onViewSite: () => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
  paymentRequestsError?: string | null;
  onRefreshPaymentRequests?: () => Promise<void>;
  onApprovePaymentRequest?: (
    userId: string,
    overridePlan?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onBlockPaymentRequest?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeletePaymentRequest?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onAddManualPaymentRequest?: (input: {
    name?: string;
    phone: string;
    email: string;
    plan: string;
    amount: number;
    days: number;
  }) => Promise<{ ok: boolean; ref?: string; error?: string }>;
  initialEditMovieId?: string | null;
  onClearInitialEditMovie?: () => void;
  initialEditChannelId?: string | null;
  onClearInitialEditChannel?: () => void;
  onCheckForUpdates?: () => Promise<{ ok: boolean; message?: string; error?: string }>;
}

const AdminThumb: React.FC<{ srcRef?: string; className?: string }> = ({ srcRef, className = 'h-16 w-12' }) => {
  const src = useResolvedMedia(srcRef);
  if (!src) {
    return (
      <div className={`${className} flex shrink-0 items-center justify-center rounded bg-[#1b1826]`}>
        <Film className="h-4 w-4 text-[#d4af37]/60" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      className={`${className} shrink-0 rounded bg-[#1b1826] object-cover`}
    />
  );
};

const SECRET_MASK = '****';

export const AdminPanel: React.FC<AdminPanelProps> = ({
  state,
  updateState,
  onViewSite,
  onLogout,
  onNotify,
  paymentRequestsError,
  onRefreshPaymentRequests,
  onApprovePaymentRequest,
  onBlockPaymentRequest,
  onDeletePaymentRequest,
  onAddManualPaymentRequest,
  initialEditMovieId,
  onClearInitialEditMovie,
  initialEditChannelId,
  onClearInitialEditChannel,
  onCheckForUpdates,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  /* --- MOVIES STATE --- */
  const [editMovieId, setEditMovieId] = useState('');
  const [movieTitle, setMovieTitle] = useState('');
  const [movieYear, setMovieYear] = useState('');
  const [movieDuration, setMovieDuration] = useState('');
  const [movieRating, setMovieRating] = useState('');
  const [movieGenre, setMovieGenre] = useState('');
  const [movieCategory, setMovieCategory] = useState('');
  const [movieCountry, setMovieCountry] = useState('');
  const [showAddGenreBox, setShowAddGenreBox] = useState(false);
  const [newGenreInput, setNewGenreInput] = useState('');
  const [showAddCategoryBox, setShowAddCategoryBox] = useState(false);
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [showAddCountryBox, setShowAddCountryBox] = useState(false);
  const [newCountryInput, setNewCountryInput] = useState('');
  const [editingGenreName, setEditingGenreName] = useState<string | null>(null);
  const [editingGenreDraft, setEditingGenreDraft] = useState('');
  const [editingCategoryName, setEditingCategoryName] = useState<string | null>(null);
  const [editingCategoryDraft, setEditingCategoryDraft] = useState('');
  const [tabNewGenreInput, setTabNewGenreInput] = useState('');
  const [tabNewCategoryInput, setTabNewCategoryInput] = useState('');
  const [movieActors, setMovieActors] = useState('');
  const [movieLabel, setMovieLabel] = useState('');
  const [movieBadges, setMovieBadges] = useState<string[]>([]);
  const [movieSections, setMovieSections] = useState<string[]>([]);
  const [movieDescription, setMovieDescription] = useState('');
  const [moviePosterLink, setMoviePosterLink] = useState('');
  const [movieVideoLink, setMovieVideoLink] = useState('');
  const [moviePosterPreview, setMoviePosterPreview] = useState('');
  const [posterRemoved, setPosterRemoved] = useState(false);
  const [uploadedPosterRef, setUploadedPosterRef] = useState('');
  const [uploadedVideoRef, setUploadedVideoRef] = useState('');
  const [movieDataSaverLink, setMovieDataSaverLink] = useState('');
  const [movieDataSaverUploading, setMovieDataSaverUploading] = useState(false);
  const [movieDataSaverPct, setMovieDataSaverPct] = useState(0);
  const [movieDataSaverStatus, setMovieDataSaverStatus] = useState('');
  const [moviePreviewVideoLink, setMoviePreviewVideoLink] = useState('');
  const [moviePreviewVideoUploading, setMoviePreviewVideoUploading] = useState(false);
  const [moviePreviewVideoPct, setMoviePreviewVideoPct] = useState(0);
  const [moviePreviewVideoStatus, setMoviePreviewVideoStatus] = useState('');
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('Ready');
  const [uploadInProgress, setUploadInProgress] = useState(false);
  const [movieUploadPaused, setMovieUploadPaused] = useState(false);
  const [movieUploadReady, setMovieUploadReady] = useState(false);
  const [uploadTransferText, setUploadTransferText] = useState('');
  const [uploadErrorText, setUploadErrorText] = useState('');
  const [uploadFileNameText, setUploadFileNameText] = useState('No file selected');
  const [compressPreset, setCompressPreset] = useState<VideoCompressionPreset>(() =>
    getSavedCompressionPreset()
  );
  const [isCompressingVideo, setIsCompressingVideo] = useState(false);
  const compressAbortRef = useRef<AbortController | null>(null);
  const [selectedPosterFile, setSelectedPosterFile] = useState<File | null>(null);
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const posterFileRef = useRef<HTMLInputElement | null>(null);
  const videoFileRef = useRef<HTMLInputElement | null>(null);
  const movieDataSaverFileRef = useRef<HTMLInputElement | null>(null);
  const moviePreviewVideoFileRef = useRef<HTMLInputElement | null>(null);
  const movieVideoLinkRef = useRef<HTMLInputElement | null>(null);
  const movieUploadAbortRef = useRef<AbortController | null>(null);
  const movieUploadPauseRef = useRef(false);
  const settingsPosterFileRef = useRef<HTMLInputElement | null>(null);
  const settingsVideoFileRef = useRef<HTMLInputElement | null>(null);

  /* --- BANNERS STATE --- */
  const [editBannerId, setEditBannerId] = useState('');
  const [bannerLink, setBannerLink] = useState('');
  const [bannerPreview, setBannerPreview] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubText, setBannerSubText] = useState('');
  const [bannerButtonText, setBannerButtonText] = useState('');
  const [bannerUploadStatus, setBannerUploadStatus] = useState('');
  const bannerFileRef = useRef<HTMLInputElement | null>(null);

  /* --- SERIES STATE --- */
  const [editSeasonId, setEditSeasonId] = useState('');
  const [seasonSeriesTitle, setSeasonSeriesTitle] = useState('');
  const [seasonNumber, setSeasonNumber] = useState('');
  const [seasonLabel, setSeasonLabel] = useState('');
  const [seasonBadges, setSeasonBadges] = useState<string[]>([]);
  const [seasonSections, setSeasonSections] = useState<string[]>([]);
  const [seasonGenre, setSeasonGenre] = useState('');
  const [seasonCategory, setSeasonCategory] = useState('');
  const [seasonYear, setSeasonYear] = useState('');
  const [seasonDuration, setSeasonDuration] = useState('');
  const [seasonActors, setSeasonActors] = useState('');
  const [seasonDescription, setSeasonDescription] = useState('');
  const [seasonPosterLink, setSeasonPosterLink] = useState('');
  const [seasonPosterPreview, setSeasonPosterPreview] = useState('');
  const [seasonPosterRemoved, setSeasonPosterRemoved] = useState(false);
  const [seasonUploadPct, setSeasonUploadPct] = useState(0);
  const [seasonUploadStatus, setSeasonUploadStatus] = useState('Ready');
  const [seasonUploadInProgress, setSeasonUploadInProgress] = useState(false);
  const [seasonUploadTransferText, setSeasonUploadTransferText] = useState('');
  const [seasonUploadError, setSeasonUploadError] = useState('');
  const seasonPosterFileRef = useRef<HTMLInputElement | null>(null);

  const [editEpisodeId, setEditEpisodeId] = useState('');
  const [episodeSeasonId, setEpisodeSeasonId] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState('');
  const [episodeVideoLink, setEpisodeVideoLink] = useState('');
  const [uploadedEpisodeVideoRef, setUploadedEpisodeVideoRef] = useState('');
  const [episodeDataSaverLink, setEpisodeDataSaverLink] = useState('');
  const [episodeDataSaverUploading, setEpisodeDataSaverUploading] = useState(false);
  const [episodeDataSaverPct, setEpisodeDataSaverPct] = useState(0);
  const [episodeDataSaverStatus, setEpisodeDataSaverStatus] = useState('');
  const [selectedEpisodeFile, setSelectedEpisodeFile] = useState<File | null>(null);
  const [episodeFileName, setEpisodeFileName] = useState('');
  const [episodeUploadPct, setEpisodeUploadPct] = useState(0);
  const [episodeUploadStatus, setEpisodeUploadStatus] = useState('Ready');
  const [episodeUploadInProgress, setEpisodeUploadInProgress] = useState(false);
  const [episodeUploadPaused, setEpisodeUploadPaused] = useState(false);
  const [episodeUploadReady, setEpisodeUploadReady] = useState(false);
  const [episodeUploadTransferText, setEpisodeUploadTransferText] = useState('');
  const [episodeUploadError, setEpisodeUploadError] = useState('');
  const episodeVideoFileRef = useRef<HTMLInputElement | null>(null);
  const episodeDataSaverFileRef = useRef<HTMLInputElement | null>(null);
  const episodeVideoLinkRef = useRef<HTMLInputElement | null>(null);
  const episodeBoxRef = useRef<HTMLDivElement | null>(null);
  const episodeUploadAbortRef = useRef<AbortController | null>(null);
  const episodeUploadPauseRef = useRef(false);

  /* --- LIVE TV STATE --- */
  const [editTvId, setEditTvId] = useState('');
  const [tvName, setTvName] = useState('');
  const [tvStreamUrl, setTvStreamUrl] = useState('');
  const [tvCategory, setTvCategory] = useState('');
  const [tvPosterLink, setTvPosterLink] = useState('');
  const [tvPosterPreview, setTvPosterPreview] = useState('');
  const [tvPosterRemoved, setTvPosterRemoved] = useState(false);
  const [tvUploadStatus, setTvUploadStatus] = useState('');
  const tvPosterFileRef = useRef<HTMLInputElement | null>(null);

  /* --- PAYMENT PLANS STATE (NAME, PRICE, DAYS) --- */
  const [editPlanId, setEditPlanId] = useState('');
  const [planNameInput, setPlanNameInput] = useState('');
  const [planPriceInput, setPlanPriceInput] = useState('');
  const [planDaysInput, setPlanDaysInput] = useState('');

  /* --- SETTINGS STATE --- */
  const [setAppName, setSetAppName] = useState(state.settings.appName);
  const [setGenreLine, setSetGenreLine] = useState(
    state.settings.genreLine !== undefined ? state.settings.genreLine : DEFAULT_GENRE_LINE
  );
  const [setCategoryLine, setSetCategoryLine] = useState(
    state.settings.categoryLine !== undefined ? state.settings.categoryLine : DEFAULT_CATEGORY_LINE
  );
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadStatus, setLogoUploadStatus] = useState('');
  const logoFileRef = useRef<HTMLInputElement | null>(null);

  /* --- R2 S3 CREDENTIALS (5 CLEAR NUMBERED FIELDS) --- */
  const [r2AccountId, setR2AccountId] = useState('');
  const [r2AccessKeyId, setR2AccessKeyId] = useState('');
  const [r2SecretKey, setR2SecretKey] = useState('');
  const [r2HasSecretKey, setR2HasSecretKey] = useState(false);
  const [r2SecretMasked, setR2SecretMasked] = useState('');
  const [r2BucketName, setR2BucketName] = useState('vjemma-movies');
  const [r2PublicUrl, setR2PublicUrl] = useState(state.settings.r2Endpoint || '');
  const [r2Saving, setR2Saving] = useState(false);
  const [r2Testing, setR2Testing] = useState(false);
  const [r2StatusMsg, setR2StatusMsg] = useState('');
  const [r2StatusOk, setR2StatusOk] = useState<boolean | null>(null);

  /* --- INTESAPAY GATEWAY SETTINGS --- */
  const [ipApiKey, setIpApiKey] = useState('');
  const [ipHasApiKey, setIpHasApiKey] = useState(false);
  const [ipApiKeyMasked, setIpApiKeyMasked] = useState('');
  const [ipMerchantId, setIpMerchantId] = useState('');
  const [ipSigningKey, setIpSigningKey] = useState('');
  const [ipHasSigningKey, setIpHasSigningKey] = useState(false);
  const [ipSigningKeyMasked, setIpSigningKeyMasked] = useState('');
  const [ipCallbackUrl, setIpCallbackUrl] = useState('https://vjemma.site/api/intesapay/callback');
  const [ipBaseUrl, setIpBaseUrl] = useState('https://api-test.intesapay.io');
  const [ipMode, setIpMode] = useState<'test' | 'live'>('test');
  const [ipSaving, setIpSaving] = useState(false);
  const [ipTesting, setIpTesting] = useState(false);
  const [ipStatusMsg, setIpStatusMsg] = useState('');
  const [ipStatusOk, setIpStatusOk] = useState<boolean | null>(null);

  /* --- GOSENTEPAY GATEWAY SETTINGS --- */
  const [gsApiKey, setGsApiKey] = useState('');
  const [gsSecretKey, setGsSecretKey] = useState('');
  const [gsHasSecret, setGsHasSecret] = useState(false);
  const [gsSecretMasked, setGsSecretMasked] = useState('');
  const [gsCallbackUrl, setGsCallbackUrl] = useState('https://vjemma.site/api/gosentepay/callback');
  const [gsBaseUrl, setGsBaseUrl] = useState('api.gosentepay.com');
  const [gsMode, setGsMode] = useState<'test' | 'live'>('test');
  const [gsSaving, setGsSaving] = useState(false);
  const [gsTesting, setGsTesting] = useState(false);
  const [gsStatusMsg, setGsStatusMsg] = useState('');
  const [gsStatusOk, setGsStatusOk] = useState<boolean | null>(null);

  const [copiedKeyId, setCopiedKeyId] = useState('');
  const [setSocialLinks, setSetSocialLinks] = useState(state.settings.socialLinks);
  const [setWhatsappUrl, setSetWhatsappUrl] = useState(state.settings.whatsappUrl || '');
  const [setTelegramUrl, setSetTelegramUrl] = useState(state.settings.telegramUrl || '');
  const [setYoutubeUrl, setSetYoutubeUrl] = useState(state.settings.youtubeUrl || '');
  const [setFacebookUrl, setSetFacebookUrl] = useState(state.settings.facebookUrl || '');
  const [setTiktokUrl, setSetTiktokUrl] = useState(state.settings.tiktokUrl || '');
  const [setPriceWeekly, setSetPriceWeekly] = useState(String(state.settings.priceWeekly || 5000));
  const [setPriceMonthly, setSetPriceMonthly] = useState(String(state.settings.priceMonthly || 15000));
  const [setPriceVip, setSetPriceVip] = useState(String(state.settings.priceVip || 30000));
  const [setPriceVvip, setSetPriceVvip] = useState(String(state.settings.priceVvip || 50000));

  /* --- REQUEST WALL & COMMENTS MODERATION STATE --- */
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [busyCommentKey, setBusyCommentKey] = useState<string | null>(null);

  const [setShowPosterLabel, setSetShowPosterLabel] = useState(state.settings.showPosterLabel !== false);
  const [setShowPosterRating, setSetShowPosterRating] = useState(state.settings.showPosterRating !== false);
  const [setShowPosterSocialBar, setSetShowPosterSocialBar] = useState(state.settings.showPosterSocialBar !== false);
  const [setShowPosterYear, setSetShowPosterYear] = useState(state.settings.showPosterYear !== false);
  const [setShowPosterActors, setSetShowPosterActors] = useState(state.settings.showPosterActors !== false);
  const [setShowPosterDescription, setSetShowPosterDescription] = useState(state.settings.showPosterDescription !== false);

  const [cpNew, setCpNew] = useState('');
  const [cpConfirm, setCpConfirm] = useState('');

  const lastSyncedSettingsJsonRef = useRef<string>('');
  useEffect(() => {
    const serialized = JSON.stringify(state.settings);
    if (serialized === lastSyncedSettingsJsonRef.current) return;
    lastSyncedSettingsJsonRef.current = serialized;
    setSetAppName(state.settings.appName);
    setSetGenreLine(
      state.settings.genreLine !== undefined ? state.settings.genreLine : DEFAULT_GENRE_LINE
    );
    setSetCategoryLine(
      state.settings.categoryLine !== undefined ? state.settings.categoryLine : DEFAULT_CATEGORY_LINE
    );
    setSetSocialLinks(state.settings.socialLinks);
    setSetYoutubeUrl(state.settings.youtubeUrl || '');
    setSetFacebookUrl(state.settings.facebookUrl || '');
    setSetTiktokUrl(state.settings.tiktokUrl || '');
    setSetPriceWeekly(String(state.settings.priceWeekly || 5000));
    setSetPriceMonthly(String(state.settings.priceMonthly || 15000));
    setSetPriceVip(String(state.settings.priceVip || 30000));
    setSetPriceVvip(String(state.settings.priceVvip || 50000));
    setSetShowPosterLabel(state.settings.showPosterLabel !== false);
    setSetShowPosterRating(state.settings.showPosterRating !== false);
    setSetShowPosterSocialBar(state.settings.showPosterSocialBar !== false);
    setSetShowPosterYear(state.settings.showPosterYear !== false);
    setSetShowPosterActors(state.settings.showPosterActors !== false);
    setSetShowPosterDescription(state.settings.showPosterDescription !== false);
  }, [state.settings]);

  /* --- CLIENTS / USERS & WALLET STATE --- */
  const [clientFilter, setClientFilter] = useState<'all' | 'pending' | 'approved' | 'blocked'>('all');
  const [clientSearch, setClientSearch] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newClientEmail, setNewClientEmail] = useState('');
  const [newClientPlan, setNewClientPlan] = useState<string>(
    state.settings.paymentPlans?.[0]?.name || 'Weekly'
  );
  const [isAddingManualClient, setIsAddingManualClient] = useState(false);
  const [busyClientId, setBusyClientId] = useState<string | null>(null);
  const [isRefreshingClients, setIsRefreshingClients] = useState(false);
  const [walletAdjAmount, setWalletAdjAmount] = useState('');
  const [walletAdjNote, setWalletAdjNote] = useState('');

  const hasFetchedClientsOnMountRef = useRef(false);
  useEffect(() => {
    if (hasFetchedClientsOnMountRef.current || !onRefreshPaymentRequests) return;
    hasFetchedClientsOnMountRef.current = true;
    setIsRefreshingClients(true);
    Promise.resolve(onRefreshPaymentRequests()).finally(() => setIsRefreshingClients(false));
  }, [onRefreshPaymentRequests]);

  const loadIntegrationsIntoForm = async () => {
    const res = await fetchAdminIntegrations();
    if (!res.ok || !res.data) return;
    const { r2, instapay, gosentepay } = res.data;
    setR2AccountId(r2.accountId || '');
    setR2AccessKeyId(r2.accessKeyId || '');
    setR2HasSecretKey(Boolean(r2.hasSecretKey));
    setR2SecretMasked(r2.secretKeyMasked || '');
    setR2SecretKey(r2.hasSecretKey ? SECRET_MASK : '');
    setR2BucketName(r2.bucketName || 'vjemma-movies');
    setR2PublicUrl(r2.publicUrl || '');
    if (r2.configured) {
      setR2StatusOk(true);
      setR2StatusMsg(`Connected to bucket ${r2.bucketName || 'vjemma-movies'}`);
    }
    if (instapay) {
      setIpHasApiKey(Boolean(instapay.hasApiKey));
      setIpApiKeyMasked(instapay.apiKeyMasked || '');
      setIpApiKey(instapay.hasApiKey ? SECRET_MASK : '');
      setIpMerchantId(instapay.externalMerchantId || '');
      setIpHasSigningKey(Boolean(instapay.hasSigningKey));
      setIpSigningKeyMasked(instapay.signingKeyMasked || '');
      setIpSigningKey(instapay.hasSigningKey ? SECRET_MASK : '');
      setIpCallbackUrl(instapay.callbackUrl || 'https://vjemma.site/api/intesapay/callback');
      setIpBaseUrl(
        instapay.baseUrl ||
          (instapay.mode === 'live'
            ? 'https://api.intesapay.io'
            : 'https://api-test.intesapay.io')
      );
      setIpMode(instapay.mode === 'live' ? 'live' : 'test');
      if (instapay.configured && instapay.hasApiKey) {
        setIpStatusOk(true);
        setIpStatusMsg(
          `IntesaPay (${instapay.mode === 'live' ? 'Live' : 'Test'}) saved on server.`
        );
      }
    }
    if (gosentepay) {
      setGsApiKey(gosentepay.apiKey || '');
      setGsHasSecret(Boolean(gosentepay.hasSecretKey));
      setGsSecretMasked(gosentepay.secretKeyMasked || '');
      setGsSecretKey(gosentepay.hasSecretKey ? SECRET_MASK : '');
      setGsCallbackUrl(gosentepay.callbackUrl || 'https://vjemma.site/api/gosentepay/callback');
      setGsBaseUrl(gosentepay.baseUrl || 'api.gosentepay.com');
      setGsMode(gosentepay.mode === 'live' ? 'live' : 'test');
      if (gosentepay.configured && gosentepay.hasSecretKey) {
        setGsStatusOk(true);
        setGsStatusMsg(
          `GosentePay (${gosentepay.mode === 'live' ? 'Live' : 'Test'}) saved on server.`
        );
      }
    }
  };

  useEffect(() => {
    if (state.isAdminLoggedIn) {
      loadIntegrationsIntoForm();
    }
  }, [state.isAdminLoggedIn]);

  const mediaTotal =
    state.movies.length +
    state.banners.length +
    state.episodes.length +
    (state.liveTvChannels?.length || 0);

  const nowTs = Date.now();
  const pendingClientsCount = state.users.filter((u) => u.status === 'pending').length;
  const approvedClientsCount = state.users.filter(
    (u) => u.subscribed && u.status !== 'blocked' && u.expiry > nowTs
  ).length;
  const blockedClientsCount = state.users.filter((u) => u.status === 'blocked').length;

  const oneLineGenres = parseGenreLine(state.settings.genreLine);
  const oneLineCategories = parseCategoryLine(state.settings.categoryLine);
  const oneLineCountries = Array.from(
    new Map(
      [
        ...DEFAULT_COUNTRIES_LIST,
        ...parseCountryLine(state.settings.countryLine),
        ...(movieCountry.trim() ? [movieCountry.trim()] : []),
      ].map((c) => [c.toLowerCase(), c])
    ).values()
  );

  const selectedMovieGenres = parseMovieGenres(movieGenre);
  const availableMovieGenreChoices = Array.from(
    new Map(
      [...oneLineGenres, ...selectedMovieGenres]
        .filter((g) => g.trim().toLowerCase() !== 'vj translated')
        .map((g) => [g.toLowerCase(), g])
    ).values()
  );

  const selectedMovieCategories = parseMovieGenres(movieCategory);
  const availableMovieCategoryChoices = Array.from(
    new Map(
      [...DEFAULT_CATEGORIES_LIST, ...oneLineCategories, ...selectedMovieCategories]
        .filter((c) => c.trim().toLowerCase() !== 'vj translated')
        .map((c) => [c.toLowerCase(), c])
    ).values()
  );

  const selectedSeasonGenres = parseMovieGenres(seasonGenre);
  const availableSeasonGenreChoices = Array.from(
    new Map(
      [...oneLineGenres, ...selectedSeasonGenres]
        .filter((g) => g.trim().toLowerCase() !== 'vj translated')
        .map((g) => [g.toLowerCase(), g])
    ).values()
  );
  const selectedSeasonCategories = parseMovieGenres(seasonCategory);
  const availableSeasonCategoryChoices = Array.from(
    new Map(
      [...DEFAULT_CATEGORIES_LIST, ...oneLineCategories, ...selectedSeasonCategories]
        .filter((c) => c.trim().toLowerCase() !== 'vj translated')
        .map((c) => [c.toLowerCase(), c])
    ).values()
  );

  const pendingRequestsCount = (state.requests || []).filter((r) => r.status === 'pending').length;
  const totalCommentsCount = Object.values(state.comments || {}).reduce(
    (acc, list) => acc + (Array.isArray(list) ? list.length : 0),
    0
  );

  const toggleTagValue = (
    currentSelected: string[],
    tagName: string,
    setter: (next: string) => void
  ) => {
    const targetKey = tagName.trim().toLowerCase();
    const exists = currentSelected.some((g) => g.toLowerCase() === targetKey);
    const next = exists
      ? currentSelected.filter((g) => g.toLowerCase() !== targetKey)
      : [...currentSelected, tagName.trim()];
    setter(next.join(', '));
  };

  const toggleArrayValue = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) => {
    const targetKey = value.trim().toLowerCase();
    setter((prev) =>
      prev.some((item) => item.trim().toLowerCase() === targetKey)
        ? prev.filter((item) => item.trim().toLowerCase() !== targetKey)
        : [...prev, value.trim()]
    );
  };

  const toggleMovieGenre = (genreName: string) =>
    toggleTagValue(selectedMovieGenres, genreName, setMovieGenre);
  const toggleMovieCategory = (categoryName: string) =>
    toggleTagValue(selectedMovieCategories, categoryName, setMovieCategory);
  const toggleMovieBadge = (badge: string) => toggleArrayValue(setMovieBadges, badge);
  const toggleMovieSection = (section: string) => toggleArrayValue(setMovieSections, section);
  const toggleSeasonGenre = (genreName: string) =>
    toggleTagValue(selectedSeasonGenres, genreName, setSeasonGenre);
  const toggleSeasonCategory = (categoryName: string) =>
    toggleTagValue(selectedSeasonCategories, categoryName, setSeasonCategory);
  const toggleSeasonBadge = (badge: string) => toggleArrayValue(setSeasonBadges, badge);
  const toggleSeasonSection = (section: string) => toggleArrayValue(setSeasonSections, section);

  const handleSelectGenreDropdown = (picked: string) => {
    const clean = picked.trim();
    if (!clean) return;
    const without = selectedMovieGenres.filter((g) => g.toLowerCase() !== clean.toLowerCase());
    setMovieGenre([clean, ...without].join(', '));
  };

  const handleSelectCategoryDropdown = (picked: string) => {
    const clean = picked.trim();
    if (!clean) return;
    const without = selectedMovieCategories.filter((c) => c.toLowerCase() !== clean.toLowerCase());
    setMovieCategory([clean, ...without].join(', '));
  };

  const handleAddAndSaveNewGenre = async (rawName: string, alsoSelectOnMovie: boolean) => {
    const clean = rawName.trim();
    if (!clean) {
      onNotify('Enter a genre name.');
      return false;
    }
    const nextGenres = Array.from(
      new Map([...oneLineGenres, clean].map((g) => [g.toLowerCase(), g])).values()
    );
    const nextLine = nextGenres.join(', ');
    setSetGenreLine(nextLine);
    const syncRes = await updateState((prev) => ({
      ...prev,
      genres: nextGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
      settings: {
        ...prev.settings,
        genreLine: nextLine,
      },
    }));
    if (syncRes && !syncRes.ok) return false;
    if (alsoSelectOnMovie) {
      const without = selectedMovieGenres.filter((g) => g.toLowerCase() !== clean.toLowerCase());
      setMovieGenre([clean, ...without].join(', '));
    }
    onNotify(`Saved Live! Genre "${clean}" added.`);
    return true;
  };

  const handleAddAndSaveNewCategory = async (rawName: string, alsoSelectOnMovie: boolean) => {
    const clean = rawName.trim();
    if (!clean) {
      onNotify('Enter a category name.');
      return false;
    }
    const nextCats = Array.from(
      new Map(
        [...DEFAULT_CATEGORIES_LIST, ...oneLineCategories, clean].map((c) => [c.toLowerCase(), c])
      ).values()
    );
    const nextLine = nextCats.join(', ');
    setSetCategoryLine(nextLine);
    const syncRes = await updateState((prev) => ({
      ...prev,
      categories: nextCats.map((name, idx) => ({ id: `cat_${idx}`, name })),
      settings: {
        ...prev.settings,
        categoryLine: nextLine,
      },
    }));
    if (syncRes && !syncRes.ok) return false;
    if (alsoSelectOnMovie) {
      const without = selectedMovieCategories.filter((c) => c.toLowerCase() !== clean.toLowerCase());
      setMovieCategory([clean, ...without].join(', '));
    }
    onNotify(`Saved Live! Category "${clean}" added.`);
    return true;
  };

  const handleAddAndSaveNewCountry = async (rawName: string) => {
    const clean = rawName.trim();
    if (!clean) {
      onNotify('Enter a country name.');
      return false;
    }
    const nextCountries = Array.from(
      new Map([...oneLineCountries, clean].map((c) => [c.toLowerCase(), c])).values()
    );
    const nextLine = nextCountries.join(', ');
    const syncRes = await updateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        countryLine: nextLine,
      },
    }));
    if (syncRes && !syncRes.ok) return false;
    setMovieCountry(clean);
    setNewCountryInput('');
    setShowAddCountryBox(false);
    onNotify(`Saved Live! Country "${clean}" added without removing existing countries.`);
    return true;
  };

  const handleSaveEditedGenre = async (oldName: string, rawNewName: string) => {
    const cleanNew = rawNewName.trim();
    if (!cleanNew) {
      onNotify('Genre name cannot be empty.');
      return;
    }
    const oldKey = oldName.trim().toLowerCase();
    const nextGenres = Array.from(
      new Map(
        oneLineGenres.map((g) => {
          const val = g.toLowerCase() === oldKey ? cleanNew : g;
          return [val.toLowerCase(), val] as const;
        })
      ).values()
    );
    const nextLine = nextGenres.join(', ');
    setSetGenreLine(nextLine);

    const replaceInTags = (arr?: string[], fallback?: string) => {
      const list = parseMovieGenres(arr, fallback);
      const replaced = Array.from(
        new Map(
          list.map((t) => {
            const val = t.toLowerCase() === oldKey ? cleanNew : t;
            return [val.toLowerCase(), val] as const;
          })
        ).values()
      );
      return replaced;
    };

    const syncRes = await updateState((prev) => ({
      ...prev,
      genres: nextGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
      movies: prev.movies.map((m) => {
        const list = parseMovieGenres(m.genres, m.genre);
        if (!list.some((t) => t.toLowerCase() === oldKey)) return m;
        const nextList = replaceInTags(m.genres, m.genre);
        return { ...m, genres: nextList, genre: nextList.join(', ') };
      }),
      seasons: prev.seasons.map((s) => {
        const list = parseMovieGenres(s.genres, s.genre);
        if (!list.some((t) => t.toLowerCase() === oldKey)) return s;
        const nextList = replaceInTags(s.genres, s.genre);
        return { ...s, genres: nextList, genre: nextList.join(', ') };
      }),
      settings: {
        ...prev.settings,
        genreLine: nextLine,
      },
    }));
    if (syncRes && !syncRes.ok) return;
    setEditingGenreName(null);
    setEditingGenreDraft('');
    onNotify(`Saved Live! Genre updated to "${cleanNew}" for all users.`);
  };

  const handleSaveEditedCategory = async (oldName: string, rawNewName: string) => {
    const cleanNew = rawNewName.trim();
    if (!cleanNew) {
      onNotify('Category name cannot be empty.');
      return;
    }
    const oldKey = oldName.trim().toLowerCase();
    const nextCats = Array.from(
      new Map(
        oneLineCategories.map((c) => {
          const val = c.toLowerCase() === oldKey ? cleanNew : c;
          return [val.toLowerCase(), val] as const;
        })
      ).values()
    );
    const nextLine = nextCats.join(', ');
    setSetCategoryLine(nextLine);

    const replaceInTags = (arr?: string[], fallback?: string) => {
      const list = parseMovieGenres(arr, fallback);
      return Array.from(
        new Map(
          list.map((t) => {
            const val = t.toLowerCase() === oldKey ? cleanNew : t;
            return [val.toLowerCase(), val] as const;
          })
        ).values()
      );
    };

    const syncRes = await updateState((prev) => ({
      ...prev,
      categories: nextCats.map((name, idx) => ({ id: `cat_${idx}`, name })),
      movies: prev.movies.map((m) => {
        const list = parseMovieGenres(m.categories, m.category);
        if (!list.some((t) => t.toLowerCase() === oldKey)) return m;
        const nextList = replaceInTags(m.categories, m.category);
        return { ...m, categories: nextList, category: nextList.join(', ') };
      }),
      seasons: prev.seasons.map((s) => {
        const list = parseMovieGenres(s.categories, s.category);
        if (!list.some((t) => t.toLowerCase() === oldKey)) return s;
        const nextList = replaceInTags(s.categories, s.category);
        return { ...s, categories: nextList, category: nextList.join(', ') };
      }),
      settings: {
        ...prev.settings,
        categoryLine: nextLine,
      },
    }));
    if (syncRes && !syncRes.ok) return;
    setEditingCategoryName(null);
    setEditingCategoryDraft('');
    onNotify(`Saved Live! Category updated to "${cleanNew}" for all users.`);
  };

  const configuredPaymentPlans =
    Array.isArray(state.settings.paymentPlans) && state.settings.paymentPlans.length > 0
      ? state.settings.paymentPlans
      : [
          { id: 'plan_weekly', name: 'Weekly', price: Number(state.settings.priceWeekly || 5000), days: 7 },
          { id: 'plan_monthly', name: 'Monthly', price: Number(state.settings.priceMonthly || 15000), days: 30 },
          { id: 'plan_vip', name: 'VIP', price: Number(state.settings.priceVip || 30000), days: 30 },
          { id: 'plan_vvip', name: 'VVIP', price: Number(state.settings.priceVvip || 50000), days: 30 },
        ];

  /* --- MOVIES HANDLERS --- */
  const refreshUploadFileLabel = (pOverride?: File | null, vOverride?: File | null) => {
    const pFile = pOverride !== undefined ? pOverride : selectedPosterFile || posterFileRef.current?.files?.[0] || null;
    const vFile = vOverride !== undefined ? vOverride : selectedVideoFile || videoFileRef.current?.files?.[0] || null;
    const parts: string[] = [];
    if (pFile) parts.push('Poster: ' + pFile.name);
    if (vFile) parts.push('Movie: ' + vFile.name);
    setUploadFileNameText(parts.length ? parts.join(' | ') : 'Ready for file or link');
  };

  const handlePosterFileChange = (fileOverride?: File | null) => {
    const file = fileOverride || posterFileRef.current?.files?.[0] || null;
    if (file) {
      setSelectedPosterFile(file);
      setPosterRemoved(false);
      setUploadedPosterRef('');
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setMoviePosterPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
    refreshUploadFileLabel(file, undefined);
  };

  const handleVideoFileChange = (fileOverride?: File | null) => {
    const file = fileOverride || videoFileRef.current?.files?.[0] || null;
    if (file) {
      setSelectedVideoFile(file);
      setUploadedVideoRef('');
      setMovieUploadReady(false);
      setUploadErrorText('');
      const sizeStr = formatBytesShort(file.size);
      setUploadPct(0);
      setUploadTransferText(formatUploadProgressBanner(0, 0, file.size));
      setUploadStatus(sizeStr ? `Uploading ${file.name} (${sizeStr})...` : `Uploading ${file.name}...`);
      refreshUploadFileLabel(undefined, file);
      void startMovieVideoFileUpload(file);
    } else {
      refreshUploadFileLabel(undefined, null);
    }
  };

  const removeMoviePoster = () => {
    setPosterRemoved(true);
    setMoviePosterPreview('');
    setMoviePosterLink('');
    setUploadedPosterRef('');
    setSelectedPosterFile(null);
    if (posterFileRef.current) posterFileRef.current.value = '';
    if (settingsPosterFileRef.current) settingsPosterFileRef.current.value = '';
    refreshUploadFileLabel(null, undefined);
    onNotify('Poster removed. Tap SAVE MOVIE to apply.');
  };

  const pauseMovieUpload = () => {
    movieUploadPauseRef.current = true;
    movieUploadAbortRef.current?.abort();
  };

  const cancelMovieUpload = () => {
    movieUploadPauseRef.current = false;
    movieUploadAbortRef.current?.abort();
    movieUploadAbortRef.current = null;
    setMovieUploadPaused(false);
  };

  const resumeMovieUpload = () => {
    const file = selectedVideoFile || videoFileRef.current?.files?.[0] || settingsVideoFileRef.current?.files?.[0];
    if (file) {
      void startMovieVideoFileUpload(file);
    } else {
      onNotify('Select the same video file to resume upload from where it stopped.');
      videoFileRef.current?.click();
    }
  };

  const startMovieVideoFileUpload = async (fileToUpload: File) => {
    if (uploadInProgress) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required to upload media.');
      return;
    }

    movieUploadPauseRef.current = false;
    setMovieUploadPaused(false);
    const controller = new AbortController();
    movieUploadAbortRef.current = controller;

    const resumeInfo = await getResumableUploadInfo(fileToUpload, 'movies');
    let effectiveFile = fileToUpload;

    setUploadInProgress(true);
    setMovieUploadReady(false);
    setUploadErrorText('');

    // Auto-compress only fresh uploads (skip compression when resuming an already-started upload)
    if (!resumeInfo && compressPreset !== 'off') {
      const compCtrl = new AbortController();
      compressAbortRef.current = compCtrl;
      setIsCompressingVideo(true);
      setUploadPct(1);
      setUploadTransferText('Preparing auto-compression...');
      setUploadStatus('Optimizing video size before upload...');
      try {
        const compRes = await compressVideoIfBeneficial(fileToUpload, compressPreset, {
          signal: compCtrl.signal,
          onProgress: (p) => {
            setUploadPct(p.pct);
            setUploadTransferText(p.bannerText);
            setUploadStatus(p.bannerText);
          },
        });
        effectiveFile = compRes.file;
        if (compRes.compressed) {
          const msg = `Compressed ${formatBytesShort(compRes.originalBytes)} → ${formatBytesShort(
            compRes.finalBytes
          )} (${compRes.savedPct}% smaller) — uploading to R2...`;
          setUploadTransferText(msg);
          setUploadStatus(msg);
          onNotify(msg);
        } else if (compRes.skippedReason) {
          setUploadStatus(compRes.skippedReason);
        }
      } finally {
        compressAbortRef.current = null;
        setIsCompressingVideo(false);
      }
    }

    const activeResume = await getResumableUploadInfo(effectiveFile, 'movies');
    const initialPct = activeResume ? Math.max(1, activeResume.pct) : 1;
    const initialLoaded = activeResume ? activeResume.uploadedBytes : 0;

    setUploadPct(initialPct);
    const startBanner = activeResume
      ? `Resuming at ${initialPct}% (${formatBytesShort(initialLoaded)} / ${formatBytesShort(effectiveFile.size)})...`
      : formatUploadProgressBanner(initialPct, initialLoaded, effectiveFile.size);
    setUploadTransferText(startBanner);
    setUploadStatus(startBanner);

    try {
      const uploadedUrl = await uploadLargeFile(
        effectiveFile,
        'movies',
        (pct, loaded, total, meta) => {
          const safeTotal = total || effectiveFile.size;
          const banner = meta?.bannerText || formatUploadProgressBanner(pct, loaded ?? 0, safeTotal, meta);
          setUploadPct(pct);
          setUploadTransferText(banner);
          setUploadStatus(banner);
        },
        {
          signal: controller.signal,
          shouldPause: () => movieUploadPauseRef.current,
          onStatus: (note) => {
            setUploadTransferText(note);
            setUploadStatus(note);
          },
        }
      );
      setUploadedVideoRef(uploadedUrl);
      setMovieVideoLink(uploadedUrl);
      setSelectedVideoFile(null);
      if (videoFileRef.current) videoFileRef.current.value = '';
      if (settingsVideoFileRef.current) settingsVideoFileRef.current.value = '';
      setUploadPct(100);
      setMovieUploadReady(true);
      setMovieUploadPaused(false);
      setUploadTransferText(formatUploadProgressBanner(100, effectiveFile.size, effectiveFile.size));
      setUploadStatus('Video uploaded directly to Cloudflare R2! Click SAVE MOVIE.');
      onNotify('Video uploaded to Cloudflare R2! Click SAVE MOVIE to publish.');
    } catch (err) {
      if ((err as Error)?.name === 'PausedError' || movieUploadPauseRef.current) {
        setMovieUploadPaused(true);
        setUploadErrorText('');
        const pausedMsg = `Paused at ${uploadPct}% — Tap Resume to continue without losing chunks.`;
        setUploadTransferText(pausedMsg);
        setUploadStatus(pausedMsg);
        onNotify('Upload paused. Progress saved — tap Resume anytime.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'R2 upload failed.';
      setUploadErrorText(msg);
      setUploadStatus(msg);
      onNotify(msg);
    } finally {
      movieUploadAbortRef.current = null;
      setUploadInProgress(false);
    }
  };

  const handlePasteMovieLink = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const clip = (await navigator.clipboard.readText()).trim();
        if (clip && /^https?:\/\//i.test(clip)) {
          setMovieVideoLink(clip);
          setUploadedVideoRef(clip);
          setSelectedVideoFile(null);
          setMovieUploadReady(true);
          setUploadErrorText('');
          onNotify('Video link pasted! Now click SAVE MOVIE.');
          return;
        }
      }
    } catch {
      // Clipboard read not granted — focus input box cleanly
    }
    movieVideoLinkRef.current?.focus();
    onNotify('Paste your pub-...r2.dev link into the Video Link box below.');
  };

  const startMovieUpload = async () => {
    if (uploadInProgress) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required to upload media.');
      return;
    }

    const pFile =
      selectedPosterFile || posterFileRef.current?.files?.[0] || settingsPosterFileRef.current?.files?.[0];
    const vFile =
      selectedVideoFile || videoFileRef.current?.files?.[0] || settingsVideoFileRef.current?.files?.[0];
    const pLink = moviePosterLink.trim();
    const vLink = movieVideoLink.trim();

    if (!pFile && !pLink && !vFile && !vLink && !uploadedPosterRef && !uploadedVideoRef) {
      videoFileRef.current?.click();
      return;
    }

    movieUploadPauseRef.current = false;
    setMovieUploadPaused(false);
    const controller = new AbortController();
    movieUploadAbortRef.current = controller;

    setUploadInProgress(true);
    setMovieUploadReady(false);
    setUploadErrorText('');
    setUploadTransferText('');
    refreshUploadFileLabel(pFile || null, vFile || null);
    setUploadPct(1);
    setUploadStatus('Connecting to Cloudflare R2...');

    try {
      if (pFile) {
        setUploadStatus(`Uploading Poster (${pFile.name}) to R2...`);
        const nextPosterUrl = await uploadLargeFile(
          pFile,
          'posters',
          (pct, loaded, total, meta) => {
            const scaled = vFile ? Math.round(pct * 0.2) : pct;
            setUploadPct(scaled);
            setUploadTransferText(
              meta?.bannerText || formatUploadProgressBanner(scaled, loaded ?? 0, total || pFile.size, meta)
            );
          },
          { signal: controller.signal }
        );
        setUploadedPosterRef(nextPosterUrl);
        setMoviePosterLink(nextPosterUrl);
        setMoviePosterPreview(nextPosterUrl);
        setPosterRemoved(false);
        setSelectedPosterFile(null);
        if (posterFileRef.current) posterFileRef.current.value = '';
        if (settingsPosterFileRef.current) settingsPosterFileRef.current.value = '';
      }

      if (vFile) {
        let effectiveFile = vFile;
        const hasResume = await getResumableUploadInfo(vFile, 'movies');
        if (!hasResume && compressPreset !== 'off') {
          const compCtrl = new AbortController();
          compressAbortRef.current = compCtrl;
          setIsCompressingVideo(true);
          try {
            const compRes = await compressVideoIfBeneficial(vFile, compressPreset, {
              signal: compCtrl.signal,
              onProgress: (p) => {
                setUploadPct(p.pct);
                setUploadTransferText(p.bannerText);
                setUploadStatus(p.bannerText);
              },
            });
            effectiveFile = compRes.file;
          } finally {
            compressAbortRef.current = null;
            setIsCompressingVideo(false);
          }
        }
        const nextVideoUrl = await uploadLargeFile(
          effectiveFile,
          'movies',
          (pct, loaded, total, meta) => {
            const banner = meta?.bannerText || formatUploadProgressBanner(pct, loaded ?? 0, total || effectiveFile.size, meta);
            setUploadPct(pct);
            setUploadTransferText(banner);
            setUploadStatus(banner);
          },
          {
            signal: controller.signal,
            shouldPause: () => movieUploadPauseRef.current,
            onStatus: (note) => {
              setUploadTransferText(note);
              setUploadStatus(note);
            },
          }
        );
        setUploadedVideoRef(nextVideoUrl);
        setMovieVideoLink(nextVideoUrl);
        setSelectedVideoFile(null);
        if (videoFileRef.current) videoFileRef.current.value = '';
        if (settingsVideoFileRef.current) settingsVideoFileRef.current.value = '';
      }

      setUploadPct(100);
      setMovieUploadReady(true);
      setMovieUploadPaused(false);
      setUploadStatus('Uploaded to R2! Click SAVE MOVIE.');
      onNotify('Upload complete! Click SAVE MOVIE to save.');
    } catch (err) {
      if ((err as Error)?.name === 'PausedError' || movieUploadPauseRef.current) {
        setMovieUploadPaused(true);
        setUploadErrorText('');
        setUploadStatus('Upload paused. Tap Resume to continue.');
        onNotify('Upload paused.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'R2 upload failed.';
      setUploadErrorText(msg);
      setUploadStatus(msg);
      onNotify(`R2 Upload Error: ${msg}`);
    } finally {
      movieUploadAbortRef.current = null;
      setUploadInProgress(false);
    }
  };

  const resetMovieForm = () => {
    movieUploadPauseRef.current = false;
    setEditMovieId('');
    setMovieTitle('');
    setMovieYear('');
    setMovieDuration('');
    setMovieRating('');
    setMovieGenre('');
    setMovieCategory('');
    setMovieCountry('');
    setShowAddGenreBox(false);
    setNewGenreInput('');
    setShowAddCategoryBox(false);
    setNewCategoryInput('');
    setShowAddCountryBox(false);
    setNewCountryInput('');
    setMovieActors('');
    setMovieLabel('');
    setMovieBadges([]);
    setMovieSections([]);
    setMovieDescription('');
    setMoviePosterLink('');
    setMovieVideoLink('');
    setMovieDataSaverLink('');
    setMovieDataSaverUploading(false);
    setMovieDataSaverPct(0);
    setMovieDataSaverStatus('');
    setMoviePreviewVideoLink('');
    setMoviePreviewVideoUploading(false);
    setMoviePreviewVideoPct(0);
    setMoviePreviewVideoStatus('');
    setMoviePosterPreview('');
    setPosterRemoved(false);
    setUploadedPosterRef('');
    setUploadedVideoRef('');
    setSelectedPosterFile(null);
    setSelectedVideoFile(null);
    setUploadPct(0);
    setUploadStatus('Ready');
    setMovieUploadPaused(false);
    setMovieUploadReady(false);
    setUploadTransferText('');
    setUploadErrorText('');
    setUploadFileNameText('No file selected');
    if (posterFileRef.current) posterFileRef.current.value = '';
    if (videoFileRef.current) videoFileRef.current.value = '';
    if (movieDataSaverFileRef.current) movieDataSaverFileRef.current.value = '';
    if (moviePreviewVideoFileRef.current) moviePreviewVideoFileRef.current.value = '';
    if (settingsPosterFileRef.current) settingsPosterFileRef.current.value = '';
    if (settingsVideoFileRef.current) settingsVideoFileRef.current.value = '';
  };

  const handleMovieDataSaverFileUpload = async (file?: File | null) => {
    if (!file || movieDataSaverUploading) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required.');
      return;
    }
    setMovieDataSaverUploading(true);
    setMovieDataSaverPct(1);
    setMovieDataSaverStatus(`Optimizing 360p Data Saver (${file.name})...`);
    try {
      const compRes = await compressVideoIfBeneficial(file, 'saver_360p', {
        onProgress: (p) => {
          setMovieDataSaverPct(Math.round(p.pct * 0.45));
          setMovieDataSaverStatus(p.bannerText);
        },
      });
      const fileToSend = compRes.file;
      setMovieDataSaverStatus(
        compRes.compressed
          ? `Compressed ${compRes.savedPct}% smaller — uploading Data Saver...`
          : `Uploading Data Saver (${fileToSend.name})...`
      );
      const uploadedUrl = await uploadLargeFile(fileToSend, 'movies', (pct, _loaded, _total, meta) => {
        setMovieDataSaverPct(pct);
        setMovieDataSaverStatus(meta?.bannerText || `Uploading Data Saver: ${pct}%`);
      }, {
        onStatus: (note) => setMovieDataSaverStatus(note),
      });
      setMovieDataSaverLink(uploadedUrl);
      setMovieDataSaverPct(100);
      setMovieDataSaverStatus('Data Saver 360p file ready! Click SAVE MOVIE.');
      onNotify('Data Saver video uploaded! Click SAVE MOVIE.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Data Saver upload failed.';
      setMovieDataSaverStatus(`Error: ${msg}`);
      onNotify(msg);
    } finally {
      setMovieDataSaverUploading(false);
      if (movieDataSaverFileRef.current) movieDataSaverFileRef.current.value = '';
    }
  };

  const handleMoviePreviewVideoFileUpload = async (file?: File | null) => {
    if (!file || moviePreviewVideoUploading) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required.');
      return;
    }
    setMoviePreviewVideoUploading(true);
    setMoviePreviewVideoPct(1);
    setMoviePreviewVideoStatus(`Optimizing Preview Clip (${file.name})...`);
    try {
      const compRes =
        compressPreset === 'off'
          ? { file, compressed: false, savedPct: 0 }
          : await compressVideoIfBeneficial(file, 'saver_360p', {
              onProgress: (p) => {
                setMoviePreviewVideoPct(Math.round(p.pct * 0.45));
                setMoviePreviewVideoStatus(p.bannerText);
              },
            });
      const fileToSend = compRes.file;
      setMoviePreviewVideoStatus(
        compRes.compressed
          ? `Compressed ${compRes.savedPct}% smaller — uploading Preview Clip...`
          : `Uploading Preview Clip (${fileToSend.name})...`
      );
      const uploadedUrl = await uploadLargeFile(fileToSend, 'movies', (pct, _loaded, _total, meta) => {
        setMoviePreviewVideoPct(pct);
        setMoviePreviewVideoStatus(meta?.bannerText || `Uploading Preview Clip: ${pct}%`);
      }, {
        onStatus: (note) => setMoviePreviewVideoStatus(note),
      });
      setMoviePreviewVideoLink(uploadedUrl);
      setMoviePreviewVideoPct(100);
      setMoviePreviewVideoStatus('Preview clip ready! Click SAVE MOVIE.');
      onNotify('2-min preview clip uploaded! Click SAVE MOVIE.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Preview clip upload failed.';
      setMoviePreviewVideoStatus(`Error: ${msg}`);
      onNotify(msg);
    } finally {
      setMoviePreviewVideoUploading(false);
      if (moviePreviewVideoFileRef.current) moviePreviewVideoFileRef.current.value = '';
    }
  };

  const commitMovieToState = async (posterUrl: string, videoUrl: string) => {
    const title = movieTitle.trim();
    const cleanGenresList = parseMovieGenres(movieGenre);
    const cleanGenre = cleanGenresList.join(', ');
    const cleanCategoriesList = parseMovieGenres(movieCategory);
    const cleanCategory = cleanCategoriesList.join(', ');
    const cleanCountry = movieCountry.trim();
    const cleanLabel = movieLabel.trim();
    const cleanPosterInput = sanitizeAssetUrl(posterUrl) || sanitizeAssetUrl(moviePosterLink.trim()) || uploadedPosterRef;
    const cleanVideoInput = sanitizeAssetUrl(videoUrl) || sanitizeAssetUrl(movieVideoLink.trim()) || uploadedVideoRef;
    const cleanDataSaverInput = sanitizeAssetUrl(movieDataSaverLink.trim());
    const cleanPreviewInput = sanitizeAssetUrl(moviePreviewVideoLink.trim());

    const syncRes = await updateState((prev) => {
      if (editMovieId) {
        return {
          ...prev,
          movies: prev.movies.map((m) =>
            m.id === editMovieId
              ? {
                  ...m,
                  title,
                  year: movieYear.trim(),
                  duration: movieDuration.trim(),
                  rating: movieRating.trim(),
                  category: cleanCategory,
                  categories: cleanCategoriesList,
                  genre: cleanGenre,
                  genres: cleanGenresList,
                  badges: movieBadges,
                  sections: movieSections,
                  country: cleanCountry,
                  actors: movieActors.trim(),
                  label: cleanLabel,
                  description: movieDescription.trim(),
                  poster: posterRemoved ? '' : cleanPosterInput || m.poster || '',
                  video: cleanVideoInput || m.video || '',
                  dataSaverVideo: cleanDataSaverInput,
                  previewVideo: cleanPreviewInput,
                }
              : m
          ),
        };
      }
      return {
        ...prev,
        movies: [
          {
            id: 'mov_' + Date.now(),
            title,
            year: movieYear.trim(),
            duration: movieDuration.trim(),
            rating: movieRating.trim(),
            category: cleanCategory,
            categories: cleanCategoriesList,
            genre: cleanGenre,
            genres: cleanGenresList,
            badges: movieBadges,
            sections: movieSections,
            country: cleanCountry,
            actors: movieActors.trim(),
            label: cleanLabel,
            description: movieDescription.trim(),
            poster: posterRemoved ? '' : posterUrl || '',
            video: videoUrl || '',
            ...(cleanDataSaverInput ? { dataSaverVideo: cleanDataSaverInput } : {}),
            ...(cleanPreviewInput ? { previewVideo: cleanPreviewInput } : {}),
            createdAt: Date.now(),
          },
          ...prev.movies,
        ],
      };
    });

    if (syncRes && !syncRes.ok) {
      return false;
    }
    resetMovieForm();
    return true;
  };

  const saveMovieRecord = async () => {
    if (uploadInProgress) {
      onNotify('Please wait for R2 upload to complete.');
      return;
    }
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required.');
      return;
    }
    const title = movieTitle.trim();
    if (!title) {
      onNotify('Please enter Movie / Poster Title.');
      return;
    }

    const pFile =
      selectedPosterFile || posterFileRef.current?.files?.[0] || settingsPosterFileRef.current?.files?.[0];
    const vFile =
      selectedVideoFile || videoFileRef.current?.files?.[0] || settingsVideoFileRef.current?.files?.[0];

    const existingMovie = editMovieId
      ? state.movies.find((x) => x.id === editMovieId)
      : undefined;

    let nextPosterRef = posterRemoved
      ? ''
      : uploadedPosterRef ||
        sanitizeAssetUrl(moviePosterLink.trim()) ||
        existingMovie?.poster ||
        '';
    let nextVideoRef =
      uploadedVideoRef ||
      sanitizeAssetUrl(movieVideoLink.trim()) ||
      existingMovie?.video ||
      '';

    if (pFile || vFile) {
      setUploadInProgress(true);
      setMovieUploadReady(false);
      setUploadErrorText('');
      setUploadTransferText('');
      refreshUploadFileLabel(pFile || null, vFile || null);
      setUploadPct(2);
      setUploadStatus('Connecting to Cloudflare R2...');
      try {
        if (pFile) {
          const pTotalStr = formatBytesShort(pFile.size);
          setUploadStatus(`Uploading Poster (${pFile.name}) to R2...`);
          nextPosterRef = await uploadLargeFile(pFile, 'posters', (pct, loaded, total) => {
            setUploadPct(vFile ? Math.round(pct * 0.25) : pct);
            const lStr = formatBytesShort(loaded);
            const tStr = formatBytesShort(total) || pTotalStr;
            if (lStr && tStr) setUploadTransferText(`Poster: ${lStr} / ${tStr}`);
          });
          setUploadedPosterRef(nextPosterRef);
          setMoviePosterLink(nextPosterRef);
        }
        if (vFile) {
          setUploadStatus(`Uploading Movie (${vFile.name}) to Cloudflare R2...`);
          const baseOffset = pFile ? 25 : 0;
          const span = pFile ? 75 : 100;
          nextVideoRef = await uploadLargeFile(vFile, 'movies', (pct, loaded, total, meta) => {
            setUploadPct(Math.min(99, Math.round(baseOffset + (pct / 100) * span)));
            if (meta?.bannerText) {
              setUploadTransferText(meta.bannerText);
            } else {
              const lStr = formatBytesShort(loaded);
              const tStr = formatBytesShort(total) || formatBytesShort(vFile.size);
              if (lStr && tStr) setUploadTransferText(`${lStr} / ${tStr}`);
            }
          });
          setUploadedVideoRef(nextVideoRef);
          setMovieVideoLink(nextVideoRef);
        }
        setUploadPct(100);
        setMovieUploadReady(true);
        setUploadStatus('Uploaded to R2 & Saved to Cloud Database!');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'R2 upload failed.';
        setUploadErrorText(msg);
        setUploadStatus(`Upload error: ${msg}`);
        onNotify(`R2 Upload Error: ${msg}`);
        setUploadInProgress(false);
        return;
      }
      setUploadInProgress(false);
    }

    const ok = await commitMovieToState(nextPosterRef, nextVideoRef);
    if (ok) {
      onNotify('Movie & poster saved live!');
    }
  };

  const startEditMovie = async (id: string, stayOnCurrentTab = false) => {
    const m = state.movies.find((x) => x.id === id);
    if (!m) return;
    if (!stayOnCurrentTab) setActiveTab('movies');
    setEditMovieId(m.id);
    setMovieTitle(m.title);
    setMovieYear(m.year || '');
    setMovieDuration(m.duration || '');
    setMovieRating(m.rating || '');
    setMovieGenre(parseMovieGenres(m.genres, m.genre).join(', '));
    setMovieCategory(parseMovieGenres(m.categories, m.category).join(', '));
    setMovieCountry(m.country || '');
    setMovieActors(m.actors || '');
    setMovieLabel(m.label || '');
    setMovieBadges(getEffectivePosterBadges(m));
    setMovieSections(parseMovieGenres(m.sections));
    setMovieDescription(m.description || '');
    setMoviePosterLink(m.poster || '');
    setMovieVideoLink(m.video || '');
    setMovieDataSaverLink(m.dataSaverVideo || '');
    setMovieDataSaverStatus(m.dataSaverVideo ? 'Data Saver 360p video attached' : '');
    setMoviePreviewVideoLink(m.previewVideo || '');
    setMoviePreviewVideoStatus(m.previewVideo ? 'Free 2-min preview clip attached' : '');
    setPosterRemoved(false);
    setUploadedPosterRef(m.poster || '');
    setUploadedVideoRef(m.video || '');
    setMovieUploadReady(true);
    const resolvedPoster = await resolveMediaUrl(m.poster);
    setMoviePosterPreview(resolvedPoster || m.poster || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (initialEditMovieId) {
      startEditMovie(initialEditMovieId);
      onClearInitialEditMovie?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditMovieId]);

  useEffect(() => {
    if (initialEditChannelId) {
      startEditTvChannel(initialEditChannelId, 'livetv');
      onClearInitialEditChannel?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEditChannelId]);

  const deleteMoviePosterOnly = async (id: string) => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      movies: prev.movies.map((m) => (m.id === id ? { ...m, poster: '' } : m)),
    }));
    if (syncRes && !syncRes.ok) return;
    if (editMovieId === id) {
      setPosterRemoved(true);
      setMoviePosterPreview('');
      setMoviePosterLink('');
      setUploadedPosterRef('');
    }
    onNotify('Saved Live! Poster deleted from R2.');
  };

  const deleteMovie = async (id: string) => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      movies: prev.movies.filter((m) => m.id !== id),
    }));
    if (syncRes && !syncRes.ok) return;
    if (editMovieId === id) resetMovieForm();
    onNotify('Saved Live! Movie deleted from R2.');
  };

  /* --- BANNERS HANDLERS --- */
  const resetBannerForm = () => {
    setEditBannerId('');
    setBannerLink('');
    setBannerPreview('');
    setBannerTitle('');
    setBannerSubText('');
    setBannerButtonText('');
    setBannerUploadStatus('');
    if (bannerFileRef.current) bannerFileRef.current.value = '';
  };

  const handleBannerFileChange = () => {
    const file = bannerFileRef.current?.files?.[0];
    if (file) {
      setBannerUploadStatus(`Selected ${file.name} — ready to upload to R2`);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setBannerPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const saveBannerRecord = async () => {
    if (!editBannerId && state.banners.length >= 10) {
      onNotify('Maximum 10 banners allowed.');
      return;
    }
    const file = bannerFileRef.current?.files?.[0];
    let imageRef = bannerLink.trim();
    if (file) {
      try {
        setBannerUploadStatus(`Uploading banner (${file.name}) to R2...`);
        onNotify('Uploading banner image to Cloudflare R2...');
        imageRef = await uploadLargeFile(file, 'banners', (pct, _loaded, _total, meta) => {
          setBannerUploadStatus(meta?.bannerText || `Uploading banner: ${pct}%`);
        });
        setBannerUploadStatus('Banner uploaded to R2!');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Banner R2 upload failed.';
        setBannerUploadStatus(`Upload error: ${msg}`);
        onNotify(msg);
        return;
      }
    }
    if (!imageRef && !editBannerId) {
      onNotify('Upload a banner image or paste link.');
      return;
    }

    const title = bannerTitle.trim();
    const subText = bannerSubText.trim();
    const buttonText = bannerButtonText.trim();

    const syncRes = await updateState((prev) => {
      if (editBannerId) {
        return {
          ...prev,
          banners: prev.banners.map((b) =>
            b.id === editBannerId
              ? {
                  ...b,
                  image: imageRef || b.image,
                  title,
                  subText,
                  buttonText,
                }
              : b
          ),
        };
      }
      return {
        ...prev,
        banners: [
          ...prev.banners,
          {
            id: 'ban_' + Date.now(),
            image: imageRef,
            title,
            subText,
            buttonText,
          },
        ],
      };
    });

    if (syncRes && !syncRes.ok) return;
    resetBannerForm();
    onNotify('Saved Live! Banner published to R2.');
  };

  /* --- SERIES HANDLERS --- */
  const resetSeasonForm = () => {
    setEditSeasonId('');
    setSeasonSeriesTitle('');
    setSeasonNumber('');
    setSeasonLabel('');
    setSeasonBadges([]);
    setSeasonSections([]);
    setSeasonGenre('');
    setSeasonCategory('');
    setSeasonYear('');
    setSeasonDuration('');
    setSeasonActors('');
    setSeasonDescription('');
    setSeasonPosterLink('');
    setSeasonPosterPreview('');
    setSeasonPosterRemoved(false);
    setSeasonUploadPct(0);
    setSeasonUploadStatus('Ready');
    setSeasonUploadInProgress(false);
    setSeasonUploadTransferText('');
    setSeasonUploadError('');
    if (seasonPosterFileRef.current) seasonPosterFileRef.current.value = '';
  };

  const handleSeasonPosterFileChange = () => {
    const file = seasonPosterFileRef.current?.files?.[0];
    if (file) {
      setSeasonPosterRemoved(false);
      setSeasonUploadError('');
      setSeasonUploadPct(0);
      const sizeStr = formatBytesShort(file.size);
      setSeasonUploadTransferText(sizeStr ? `0 B / ${sizeStr}` : '');
      setSeasonUploadStatus(`Selected ${file.name} — ready to upload to R2`);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setSeasonPosterPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const saveSeasonRecord = async () => {
    if (seasonUploadInProgress) {
      onNotify('Please wait for season poster R2 upload to finish.');
      return;
    }
    const seriesTitle = seasonSeriesTitle.trim();
    const sNum = seasonNumber.trim();
    if (!seriesTitle || !sNum) {
      onNotify('Enter Series Title and Season Number.');
      return;
    }

    const file = seasonPosterFileRef.current?.files?.[0];
    const existingSeason = editSeasonId ? state.seasons.find((s) => s.id === editSeasonId) : undefined;
    let posterRef = seasonPosterRemoved
      ? ''
      : sanitizeAssetUrl(seasonPosterLink.trim()) || existingSeason?.poster || '';
    if (file) {
      setSeasonUploadInProgress(true);
      setSeasonUploadError('');
      setSeasonUploadPct(2);
      setSeasonUploadStatus(`Uploading Season Poster (${file.name}) to R2...`);
      try {
        const totalStr = formatBytesShort(file.size);
        posterRef = await uploadLargeFile(file, 'seasons', (pct, loaded, total, meta) => {
          setSeasonUploadPct(pct);
          if (meta?.bannerText) {
            setSeasonUploadTransferText(meta.bannerText);
          } else {
            const lStr = formatBytesShort(loaded);
            const tStr = formatBytesShort(total) || totalStr;
            if (lStr && tStr) setSeasonUploadTransferText(`${lStr} / ${tStr}`);
          }
        });
        setSeasonUploadPct(100);
        setSeasonUploadStatus('Season Poster uploaded to R2!');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Season poster R2 upload failed.';
        setSeasonUploadError(msg);
        setSeasonUploadStatus(`Upload error: ${msg}`);
        onNotify(msg);
        setSeasonUploadInProgress(false);
        return;
      }
      setSeasonUploadInProgress(false);
    }

    const cleanSeasonLabel = seasonLabel.trim();
    const cleanSeasonGenres = parseMovieGenres(seasonGenre);
    const cleanSeasonCategories = parseMovieGenres(seasonCategory);

    const syncRes = await updateState((prev) => {
      if (editSeasonId) {
        return {
          ...prev,
          seasons: prev.seasons.map((s) =>
            s.id === editSeasonId
              ? {
                  ...s,
                  seriesTitle,
                  seasonNumber: sNum,
                  label: cleanSeasonLabel,
                  badges: seasonBadges,
                  sections: seasonSections,
                  genre: cleanSeasonGenres.join(', '),
                  genres: cleanSeasonGenres,
                  category: cleanSeasonCategories.join(', '),
                  categories: cleanSeasonCategories,
                  year: seasonYear.trim(),
                  duration: seasonDuration.trim(),
                  actors: seasonActors.trim(),
                  description: seasonDescription.trim(),
                  poster: seasonPosterRemoved ? '' : posterRef || s.poster || '',
                }
              : s
          ),
        };
      }
      return {
        ...prev,
        seasons: [
          ...prev.seasons,
          {
            id: 'sea_' + Date.now(),
            seriesTitle,
            seasonNumber: sNum,
            label: cleanSeasonLabel,
            badges: seasonBadges,
            sections: seasonSections,
            genre: cleanSeasonGenres.join(', '),
            genres: cleanSeasonGenres,
            category: cleanSeasonCategories.join(', '),
            categories: cleanSeasonCategories,
            year: seasonYear.trim(),
            duration: seasonDuration.trim(),
            actors: seasonActors.trim(),
            description: seasonDescription.trim(),
            poster: seasonPosterRemoved ? '' : posterRef || '',
            createdAt: Date.now(),
          },
        ],
      };
    });

    if (syncRes && !syncRes.ok) {
      return;
    }
    resetSeasonForm();
    onNotify('Season saved live!');
  };

  const getSortedEpisodesForSeason = (seasonId: string) =>
    state.episodes
      .filter((ep) => ep.seasonId === seasonId)
      .sort((a, b) => {
        const na = Number(a.episodeNumber);
        const nb = Number(b.episodeNumber);
        const aNum = Number.isFinite(na) ? na : Number.MAX_SAFE_INTEGER;
        const bNum = Number.isFinite(nb) ? nb : Number.MAX_SAFE_INTEGER;
        if (aNum !== bNum) return aNum - bNum;
        return String(a.title || '').localeCompare(String(b.title || ''));
      });

  const getNextEpisodeNumber = (seasonId: string): string => {
    const list = state.episodes.filter((ep) => ep.seasonId === seasonId);
    if (list.length === 0) return '1';
    let maxNum = 0;
    for (const ep of list) {
      const n = parseInt(String(ep.episodeNumber || '').trim(), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
    return String(maxNum > 0 ? maxNum + 1 : list.length + 1);
  };

  const resetEpisodeForm = () => {
    episodeUploadPauseRef.current = false;
    setEditEpisodeId('');
    setEpisodeNumber('');
    setEpisodeTitle('');
    setEpisodeVideoLink('');
    setUploadedEpisodeVideoRef('');
    setEpisodeDataSaverLink('');
    setEpisodeDataSaverUploading(false);
    setEpisodeDataSaverPct(0);
    setEpisodeDataSaverStatus('');
    setSelectedEpisodeFile(null);
    setEpisodeFileName('');
    setEpisodeUploadPct(0);
    setEpisodeUploadStatus('Ready');
    setEpisodeUploadInProgress(false);
    setEpisodeUploadPaused(false);
    setEpisodeUploadReady(false);
    setEpisodeUploadTransferText('');
    setEpisodeUploadError('');
    if (episodeVideoFileRef.current) episodeVideoFileRef.current.value = '';
    if (episodeDataSaverFileRef.current) episodeDataSaverFileRef.current.value = '';
  };

  const handleEpisodeDataSaverFileUpload = async (file?: File | null) => {
    if (!file || episodeDataSaverUploading) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required.');
      return;
    }
    setEpisodeDataSaverUploading(true);
    setEpisodeDataSaverPct(1);
    setEpisodeDataSaverStatus(`Uploading Data Saver (${file.name})...`);
    try {
      const uploadedUrl = await uploadLargeFile(file, 'episodes', (pct, _loaded, _total, meta) => {
        setEpisodeDataSaverPct(pct);
        setEpisodeDataSaverStatus(meta?.bannerText || `Uploading Data Saver: ${pct}%`);
      });
      setEpisodeDataSaverLink(uploadedUrl);
      setEpisodeDataSaverPct(100);
      setEpisodeDataSaverStatus('Data Saver 360p episode ready! Click SAVE EPISODE.');
      onNotify('Episode Data Saver video uploaded! Click SAVE EPISODE.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Episode Data Saver upload failed.';
      setEpisodeDataSaverStatus(`Error: ${msg}`);
      onNotify(msg);
    } finally {
      setEpisodeDataSaverUploading(false);
      if (episodeDataSaverFileRef.current) episodeDataSaverFileRef.current.value = '';
    }
  };

  const handleEpisodeVideoFileChange = (fileOverride?: File | null) => {
    const file = fileOverride || episodeVideoFileRef.current?.files?.[0] || null;
    if (file) {
      setSelectedEpisodeFile(file);
      setUploadedEpisodeVideoRef('');
      setEpisodeUploadReady(false);
      setEpisodeUploadError('');
      setEpisodeFileName(file.name);
      setEpisodeUploadPct(0);
      const initialBanner = formatUploadProgressBanner(0, 0, file.size);
      setEpisodeUploadTransferText(initialBanner);
      setEpisodeUploadStatus(initialBanner);
      void startEpisodeVideoFileUpload(file);
    } else {
      setSelectedEpisodeFile(null);
      setEpisodeFileName('');
    }
  };

  const pauseEpisodeUpload = () => {
    episodeUploadPauseRef.current = true;
    episodeUploadAbortRef.current?.abort();
  };

  const cancelEpisodeUpload = () => {
    episodeUploadPauseRef.current = false;
    episodeUploadAbortRef.current?.abort();
    episodeUploadAbortRef.current = null;
    setEpisodeUploadPaused(false);
  };

  const resumeEpisodeUpload = () => {
    const file = selectedEpisodeFile || episodeVideoFileRef.current?.files?.[0] || null;
    if (file) {
      void startEpisodeVideoFileUpload(file);
    } else {
      onNotify('Select the same episode video file to resume upload.');
      episodeVideoFileRef.current?.click();
    }
  };

  const commitEpisodeToState = async (videoRef: string): Promise<boolean> => {
    const epNum = episodeNumber.trim();
    const title = episodeTitle.trim();
    const cleanDataSaverEp = sanitizeAssetUrl(episodeDataSaverLink.trim());
    const syncRes = await updateState((prev) => {
      if (editEpisodeId) {
        return {
          ...prev,
          episodes: prev.episodes.map((ep) =>
            ep.id === editEpisodeId
              ? {
                  ...ep,
                  seasonId: episodeSeasonId,
                  episodeNumber: epNum,
                  title,
                  video: videoRef || ep.video,
                  dataSaverVideo: cleanDataSaverEp,
                }
              : ep
          ),
        };
      }
      return {
        ...prev,
        episodes: [
          ...prev.episodes,
          {
            id: 'ep_' + Date.now(),
            seasonId: episodeSeasonId,
            episodeNumber: epNum,
            title,
            video: videoRef || '',
            ...(cleanDataSaverEp ? { dataSaverVideo: cleanDataSaverEp } : {}),
          },
        ],
      };
    });
    if (syncRes && !syncRes.ok) {
      return false;
    }
    resetEpisodeForm();
    return true;
  };

  const startEpisodeVideoFileUpload = async (file: File) => {
    if (episodeUploadInProgress) return;
    if (!state.isAdminLoggedIn) {
      onNotify('Admin login required to upload episode video.');
      return;
    }

    episodeUploadPauseRef.current = false;
    setEpisodeUploadPaused(false);
    const controller = new AbortController();
    episodeUploadAbortRef.current = controller;

    const resumeInfo = await getResumableUploadInfo(file, 'episodes');
    const initPct = resumeInfo ? Math.max(1, resumeInfo.pct) : 1;
    const initLoaded = resumeInfo ? resumeInfo.uploadedBytes : 0;

    setEpisodeUploadInProgress(true);
    setEpisodeUploadReady(false);
    setEpisodeUploadError('');
    setEpisodeFileName(file.name);
    setEpisodeUploadPct(initPct);
    const startBanner = resumeInfo
      ? `Resuming at ${initPct}% (${formatBytesShort(initLoaded)} / ${formatBytesShort(file.size)})...`
      : formatUploadProgressBanner(initPct, initLoaded, file.size);
    setEpisodeUploadTransferText(startBanner);
    setEpisodeUploadStatus(startBanner);

    try {
      const nextVideoUrl = await uploadLargeFile(
        file,
        'episodes',
        (pct, loaded, total, meta) => {
          const banner = meta?.bannerText || formatUploadProgressBanner(pct, loaded ?? 0, total || file.size, meta);
          setEpisodeUploadPct(pct);
          setEpisodeUploadTransferText(banner);
          setEpisodeUploadStatus(banner);
        },
        {
          signal: controller.signal,
          shouldPause: () => episodeUploadPauseRef.current,
        }
      );
      setUploadedEpisodeVideoRef(nextVideoUrl);
      setEpisodeVideoLink(nextVideoUrl);
      setSelectedEpisodeFile(null);
      if (episodeVideoFileRef.current) episodeVideoFileRef.current.value = '';
      setEpisodeUploadPct(100);
      setEpisodeUploadReady(true);
      setEpisodeUploadPaused(false);
      setEpisodeUploadTransferText(formatUploadProgressBanner(100, file.size, file.size));
      setEpisodeUploadStatus('Uploaded to R2! Now click SAVE EPISODE.');
      onNotify('Episode uploaded to R2! Now click SAVE EPISODE.');
    } catch (err) {
      if ((err as Error)?.name === 'PausedError' || episodeUploadPauseRef.current) {
        setEpisodeUploadPaused(true);
        setEpisodeUploadError('');
        const pausedMsg = `Paused at ${episodeUploadPct}% — Tap Resume to continue.`;
        setEpisodeUploadTransferText(pausedMsg);
        setEpisodeUploadStatus(pausedMsg);
        onNotify('Episode upload paused. Tap Resume anytime.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Episode R2 upload failed.';
      setEpisodeUploadError(msg);
      setEpisodeUploadStatus(msg);
      onNotify(`Episode R2 Upload Error: ${msg}`);
    } finally {
      episodeUploadAbortRef.current = null;
      setEpisodeUploadInProgress(false);
    }
  };

  const handlePasteEpisodeLink = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const clip = (await navigator.clipboard.readText()).trim();
        if (clip && /^https?:\/\//i.test(clip)) {
          setEpisodeVideoLink(clip);
          setUploadedEpisodeVideoRef(clip);
          setSelectedEpisodeFile(null);
          setEpisodeUploadReady(true);
          setEpisodeUploadError('');
          onNotify('Episode link pasted! Now click SAVE EPISODE.');
          return;
        }
      }
    } catch {
      // Clipboard read not granted — focus input cleanly
    }
    episodeVideoLinkRef.current?.focus();
    onNotify('Paste your pub-...r2.dev link into the Episode Link box.');
  };

  const startEpisodeUpload = async () => {
    if (episodeUploadInProgress) return;
    const file = selectedEpisodeFile || episodeVideoFileRef.current?.files?.[0] || null;
    if (!file) {
      episodeVideoFileRef.current?.click();
      return;
    }
    await startEpisodeVideoFileUpload(file);
  };

  const saveEpisodeRecord = async () => {
    if (episodeUploadInProgress) {
      onNotify('Please wait for Episode R2 upload to finish.');
      return;
    }
    if (!episodeSeasonId) {
      onNotify('Select a Season first.');
      return;
    }
    const epNum = episodeNumber.trim();
    const title = episodeTitle.trim();
    if (!epNum || !title) {
      onNotify('Enter Episode Number and Episode Title.');
      return;
    }

    const file = selectedEpisodeFile || episodeVideoFileRef.current?.files?.[0] || null;
    const existingEp = editEpisodeId ? state.episodes.find((ep) => ep.id === editEpisodeId) : undefined;
    let videoRef =
      uploadedEpisodeVideoRef ||
      sanitizeAssetUrl(episodeVideoLink.trim()) ||
      existingEp?.video ||
      '';

    if (file) {
      setEpisodeUploadInProgress(true);
      setEpisodeUploadReady(false);
      setEpisodeUploadError('');
      setEpisodeUploadPct(2);
      setEpisodeUploadStatus(`Uploading Episode (${file.name}) to Cloudflare R2...`);
      try {
        const totalStr = formatBytesShort(file.size);
        videoRef = await uploadLargeFile(file, 'episodes', (pct, loaded, total, meta) => {
          setEpisodeUploadPct(pct);
          if (meta?.bannerText) {
            setEpisodeUploadTransferText(meta.bannerText);
          } else {
            const lStr = formatBytesShort(loaded);
            const tStr = formatBytesShort(total) || totalStr;
            if (lStr && tStr) setEpisodeUploadTransferText(`${lStr} / ${tStr}`);
          }
        });
        setUploadedEpisodeVideoRef(videoRef);
        setEpisodeVideoLink(videoRef);
        setSelectedEpisodeFile(null);
        if (episodeVideoFileRef.current) episodeVideoFileRef.current.value = '';
        setEpisodeUploadPct(100);
        setEpisodeUploadReady(true);
        setEpisodeUploadStatus('Uploaded to R2 & Saved to Cloud Database!');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Episode R2 upload failed.';
        setEpisodeUploadError(msg);
        setEpisodeUploadStatus(`Upload error: ${msg}`);
        onNotify(`Episode R2 Upload Error: ${msg}`);
        setEpisodeUploadInProgress(false);
        return;
      }
      setEpisodeUploadInProgress(false);
    }

    const ok = await commitEpisodeToState(videoRef);
    if (ok) {
      onNotify('Episode saved live!');
    }
  };

  /* --- LIVE TV HANDLERS --- */
  const resetTvForm = () => {
    setEditTvId('');
    setTvName('');
    setTvStreamUrl('');
    setTvCategory('');
    setTvPosterLink('');
    setTvPosterPreview('');
    setTvPosterRemoved(false);
    setTvUploadStatus('');
    if (tvPosterFileRef.current) tvPosterFileRef.current.value = '';
  };

  const handleTvPosterFileChange = () => {
    const file = tvPosterFileRef.current?.files?.[0];
    if (file) {
      setTvPosterRemoved(false);
      setTvUploadStatus(`Selected ${file.name} — ready to upload to R2`);
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setTvPosterPreview(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const startEditTvChannel = async (id: string, targetTab?: AdminTab) => {
    const ch = (state.liveTvChannels || []).find((x) => x.id === id);
    if (!ch) return;
    if (targetTab) setActiveTab(targetTab);
    setEditTvId(ch.id);
    setTvName(ch.name);
    setTvStreamUrl(ch.streamUrl);
    setTvCategory(ch.category || '');
    setTvPosterRemoved(false);
    setTvPosterLink(ch.poster || '');
    setTvPosterPreview(await resolveMediaUrl(ch.poster));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveTvChannelRecord = async () => {
    const name = tvName.trim();
    const streamUrl = tvStreamUrl.trim();
    if (!name || !streamUrl) {
      onNotify('Enter TV Channel Name and Live TV Link.');
      return;
    }

    const file = tvPosterFileRef.current?.files?.[0];
    const existingTv = editTvId
      ? (state.liveTvChannels || []).find((x) => x.id === editTvId)
      : undefined;
    let posterRef = tvPosterRemoved
      ? ''
      : sanitizeAssetUrl(tvPosterLink.trim()) || existingTv?.poster || '';
    if (file) {
      try {
        setTvUploadStatus(`Uploading logo (${file.name}) to R2...`);
        onNotify('Uploading channel poster to Cloudflare R2...');
        posterRef = await uploadLargeFile(file, 'livetv', (pct, _loaded, _total, meta) => {
          setTvUploadStatus(meta?.bannerText || `Uploading logo: ${pct}%`);
        });
        setTvUploadStatus('TV logo uploaded to R2!');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Channel poster R2 upload failed.';
        setTvUploadStatus(`Upload error: ${msg}`);
        onNotify(msg);
        return;
      }
    }

    const syncRes = await updateState((prev) => {
      const existing = prev.liveTvChannels || [];
      if (editTvId) {
        return {
          ...prev,
          liveTvChannels: existing.map((ch) =>
            ch.id === editTvId
              ? {
                  ...ch,
                  name,
                  streamUrl,
                  category: tvCategory.trim(),
                  poster: tvPosterRemoved ? '' : posterRef || ch.poster || '',
                }
              : ch
          ),
        };
      }
      return {
        ...prev,
        liveTvChannels: [
          ...existing,
          {
            id: 'tv_' + Date.now(),
            name,
            streamUrl,
            category: tvCategory.trim(),
            poster: tvPosterRemoved ? '' : posterRef || '',
          },
        ],
      };
    });

    if (syncRes && !syncRes.ok) return;
    resetTvForm();
    onNotify('Saved Live! Live TV channel saved to R2.');
  };

  const deleteTvChannel = async (id: string) => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      liveTvChannels: (prev.liveTvChannels || []).filter((ch) => ch.id !== id),
    }));
    if (syncRes && !syncRes.ok) return;
    if (editTvId === id) resetTvForm();
    onNotify('Saved Live! Live TV channel deleted.');
  };

  /* --- GENRES & CATEGORIES HANDLER --- */
  const saveGenreLine = async () => {
    const parsedGenres = parseGenreLine(setGenreLine);
    const parsedCategories = parseCategoryLine(setCategoryLine);
    if (parsedGenres.length === 0) {
      onNotify('Enter at least one genre separated by commas.');
      return;
    }
    if (parsedCategories.length === 0) {
      onNotify('Enter at least one category separated by commas.');
      return;
    }
    const cleanGenreLine = parsedGenres.join(', ');
    const cleanCategoryLine = parsedCategories.join(', ');
    setSetGenreLine(cleanGenreLine);
    setSetCategoryLine(cleanCategoryLine);
    const syncRes = await updateState((prev) => ({
      ...prev,
      categories: parsedCategories.map((name, idx) => ({ id: `cat_${idx}`, name })),
      genres: parsedGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
      settings: {
        ...prev.settings,
        genreLine: cleanGenreLine,
        categoryLine: cleanCategoryLine,
      },
    }));
    if (syncRes && !syncRes.ok) return;
    onNotify('Saved Live! Genres & Categories updated on R2.');
  };

  /* --- PAYMENT PLANS CRUD (NAME, PRICE, DAYS) --- */
  const resetPaymentPlanForm = () => {
    setEditPlanId('');
    setPlanNameInput('');
    setPlanPriceInput('');
    setPlanDaysInput('');
  };

  const savePaymentPlanRecord = async () => {
    const name = planNameInput.trim();
    const price = Number(planPriceInput);
    const days = Number(planDaysInput);
    if (!name) {
      onNotify('Enter payment plan name (e.g. Daily, Weekly, Monthly).');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      onNotify('Enter a valid UGX price.');
      return;
    }
    if (!Number.isFinite(days) || days < 1) {
      onNotify('Enter number of days (at least 1).');
      return;
    }

    const syncRes = await updateState((prev) => {
      const current =
        Array.isArray(prev.settings.paymentPlans) && prev.settings.paymentPlans.length > 0
          ? prev.settings.paymentPlans
          : configuredPaymentPlans;
      const nextPlans = editPlanId
        ? current.map((p) =>
            p.id === editPlanId ? { ...p, name, price, days: Math.round(days) } : p
          )
        : [
            ...current,
            {
              id: 'plan_' + Date.now(),
              name,
              price,
              days: Math.round(days),
            },
          ];
      return {
        ...prev,
        settings: {
          ...prev.settings,
          paymentPlans: nextPlans,
        },
      };
    });

    if (syncRes && !syncRes.ok) return;
    resetPaymentPlanForm();
    onNotify(editPlanId ? `Saved Live! Updated "${name}" plan.` : `Saved Live! Added "${name}" plan.`);
  };

  const deletePaymentPlanRecord = async (planId: string) => {
    const currentCount = (
      Array.isArray(state.settings.paymentPlans) && state.settings.paymentPlans.length > 0
        ? state.settings.paymentPlans
        : configuredPaymentPlans
    ).length;
    if (currentCount <= 1) {
      onNotify('Keep at least one payment plan.');
      return;
    }
    const syncRes = await updateState((prev) => {
      const current =
        Array.isArray(prev.settings.paymentPlans) && prev.settings.paymentPlans.length > 0
          ? prev.settings.paymentPlans
          : configuredPaymentPlans;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          paymentPlans: current.filter((p) => p.id !== planId),
        },
      };
    });
    if (syncRes && !syncRes.ok) return;
    if (editPlanId === planId) resetPaymentPlanForm();
    onNotify('Saved Live! Payment plan deleted.');
  };

  /* --- SETTINGS HANDLERS --- */
  const copyAdminText = (id: string, val: string, label: string) => {
    const clean = (val || '').trim();
    if (!clean) {
      onNotify(`${label} is empty.`);
      return;
    }
    if (clean === SECRET_MASK) {
      onNotify(`${label} is safely saved on server (masked for security).`);
      return;
    }
    navigator.clipboard
      ?.writeText(clean)
      .then(() => {
        setCopiedKeyId(id);
        onNotify(`${label} copied!`);
        window.setTimeout(() => setCopiedKeyId((prev) => (prev === id ? '' : prev)), 2000);
      })
      .catch(() => onNotify('Could not copy to clipboard.'));
  };

  const handleSaveR2Credentials = async () => {
    if (r2Saving || r2Testing) return;
    setR2Saving(true);
    setR2StatusMsg('');
    try {
      const res = await saveR2S3Settings({
        accountId: r2AccountId,
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretKey,
        bucketName: r2BucketName,
        publicUrl: r2PublicUrl,
      });
      if (!res.ok) {
        setR2StatusOk(false);
        setR2StatusMsg(res.error || 'Could not save R2 settings.');
        onNotify(res.error || 'Could not save R2 settings.');
        return;
      }
      if (res.data?.r2) {
        setR2HasSecretKey(res.data.r2.hasSecretKey);
        setR2SecretMasked(res.data.r2.secretKeyMasked);
        setR2PublicUrl(res.data.r2.publicUrl);
        setR2SecretKey(res.data.r2.hasSecretKey ? SECRET_MASK : '');
        const syncRes = await updateState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            r2Endpoint: res.data!.r2.publicUrl || prev.settings.r2Endpoint,
          },
        }));
        if (syncRes && !syncRes.ok) {
          setR2StatusOk(false);
          setR2StatusMsg(syncRes.error || 'Could not sync R2 endpoint.');
          return;
        }
      }
      setR2StatusOk(true);
      setR2StatusMsg(res.message || `Saved Live! R2 settings for bucket ${r2BucketName}`);
      onNotify(res.message || 'Saved Live! R2 settings updated.');
    } finally {
      setR2Saving(false);
    }
  };

  const handleTestR2Credentials = async () => {
    if (r2Testing || r2Saving) return;
    setR2Testing(true);
    setR2StatusMsg('Testing connection to Cloudflare R2...');
    try {
      const res = await testR2S3Settings({
        accountId: r2AccountId,
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretKey,
        bucketName: r2BucketName,
        publicUrl: r2PublicUrl,
      });
      if (!res.ok) {
        setR2StatusOk(false);
        setR2StatusMsg(res.error || 'R2 connection test failed.');
        onNotify(res.error || 'R2 connection test failed.');
        return;
      }
      if (res.data?.r2) {
        setR2HasSecretKey(res.data.r2.hasSecretKey);
        setR2SecretMasked(res.data.r2.secretKeyMasked);
        setR2PublicUrl(res.data.r2.publicUrl);
        setR2SecretKey(res.data.r2.hasSecretKey ? SECRET_MASK : '');
      }
      const okMsg = res.message || `Connected to bucket ${r2BucketName || 'vjemma-movies'}`;
      const corsFailed = res.corsConfigured === false;
      setR2StatusOk(!corsFailed);
      setR2StatusMsg(okMsg);
      onNotify(okMsg);
    } finally {
      setR2Testing(false);
    }
  };

  const handleSaveInstaPayCredentials = async () => {
    if (ipSaving || ipTesting) return;
    setIpSaving(true);
    setIpStatusMsg('');
    try {
      const res = await saveInstaPaySettings({
        apiKey: ipApiKey,
        externalMerchantId: ipMerchantId,
        signingKey: ipSigningKey,
        callbackUrl: ipCallbackUrl,
        baseUrl: ipBaseUrl,
        mode: ipMode,
      });
      if (!res.ok) {
        setIpStatusOk(false);
        setIpStatusMsg(res.error || 'Could not save IntesaPay settings.');
        onNotify(res.error || 'Could not save IntesaPay settings.');
        return;
      }
      if (res.data?.instapay) {
        setIpHasApiKey(res.data.instapay.hasApiKey);
        setIpApiKeyMasked(res.data.instapay.apiKeyMasked);
        setIpApiKey(res.data.instapay.hasApiKey ? SECRET_MASK : '');
        setIpMerchantId(res.data.instapay.externalMerchantId || '');
        setIpHasSigningKey(res.data.instapay.hasSigningKey);
        setIpSigningKeyMasked(res.data.instapay.signingKeyMasked);
        setIpSigningKey(res.data.instapay.hasSigningKey ? SECRET_MASK : '');
        setIpCallbackUrl(res.data.instapay.callbackUrl);
        setIpBaseUrl(res.data.instapay.baseUrl);
        setIpMode(res.data.instapay.mode);
      }
      setIpStatusOk(true);
      setIpStatusMsg(res.message || 'IntesaPay settings saved securely.');
      onNotify(res.message || 'IntesaPay settings saved!');
    } finally {
      setIpSaving(false);
    }
  };

  const handleTestInstaPayCredentials = async () => {
    if (ipTesting || ipSaving) return;
    setIpTesting(true);
    setIpStatusOk(null);
    setIpStatusMsg('Testing connection to IntesaPay...');
    try {
      const res = await testInstaPaySettings({
        apiKey: ipApiKey,
        externalMerchantId: ipMerchantId,
        signingKey: ipSigningKey,
        callbackUrl: ipCallbackUrl,
        baseUrl: ipBaseUrl,
        mode: ipMode,
      });
      if (!res.ok) {
        setIpStatusOk(false);
        const failMsg = res.error || 'IntesaPay Not Working - Check Keys';
        setIpStatusMsg(failMsg);
        onNotify(failMsg);
        return;
      }
      if (res.data?.instapay) {
        setIpHasApiKey(res.data.instapay.hasApiKey);
        setIpApiKeyMasked(res.data.instapay.apiKeyMasked);
        setIpApiKey(res.data.instapay.hasApiKey ? SECRET_MASK : '');
        setIpMerchantId(res.data.instapay.externalMerchantId || '');
        setIpHasSigningKey(res.data.instapay.hasSigningKey);
        setIpSigningKeyMasked(res.data.instapay.signingKeyMasked);
        setIpSigningKey(res.data.instapay.hasSigningKey ? SECRET_MASK : '');
        setIpCallbackUrl(res.data.instapay.callbackUrl);
        setIpBaseUrl(res.data.instapay.baseUrl);
        setIpMode(res.data.instapay.mode);
      }
      const okMsg = res.message || 'IntesaPay Connected - Working';
      setIpStatusOk(true);
      setIpStatusMsg(okMsg);
      onNotify(okMsg);
    } finally {
      setIpTesting(false);
    }
  };

  const handleSaveGosentePayCredentials = async () => {
    if (gsSaving || gsTesting) return;
    setGsSaving(true);
    setGsStatusMsg('');
    try {
      const res = await saveGosentePaySettings({
        apiKey: gsApiKey,
        secretKey: gsSecretKey,
        callbackUrl: gsCallbackUrl,
        baseUrl: gsBaseUrl,
        mode: gsMode,
      });
      if (!res.ok) {
        setGsStatusOk(false);
        setGsStatusMsg(res.error || 'Could not save GosentePay settings.');
        onNotify(res.error || 'Could not save GosentePay settings.');
        return;
      }
      if (res.data?.gosentepay) {
        setGsHasSecret(res.data.gosentepay.hasSecretKey);
        setGsSecretMasked(res.data.gosentepay.secretKeyMasked);
        setGsCallbackUrl(res.data.gosentepay.callbackUrl);
        setGsBaseUrl(res.data.gosentepay.baseUrl);
        setGsMode(res.data.gosentepay.mode);
        setGsSecretKey(res.data.gosentepay.hasSecretKey ? SECRET_MASK : '');
      }
      setGsStatusOk(true);
      setGsStatusMsg(res.message || 'GosentePay settings saved securely.');
      onNotify(res.message || 'GosentePay settings saved!');
    } finally {
      setGsSaving(false);
    }
  };

  const handleTestGosentePayCredentials = async () => {
    if (gsTesting || gsSaving) return;
    setGsTesting(true);
    setGsStatusOk(null);
    setGsStatusMsg('Testing connection to api.gosentepay.com...');
    try {
      const res = await testGosentePaySettings({
        apiKey: gsApiKey,
        secretKey: gsSecretKey,
        callbackUrl: gsCallbackUrl,
        baseUrl: gsBaseUrl,
        mode: gsMode,
      });
      if (!res.ok) {
        setGsStatusOk(false);
        const failMsg = res.error || 'GosentePay Not Working - Check Keys';
        setGsStatusMsg(failMsg);
        onNotify(failMsg);
        return;
      }
      if (res.data?.gosentepay) {
        setGsHasSecret(res.data.gosentepay.hasSecretKey);
        setGsSecretMasked(res.data.gosentepay.secretKeyMasked);
        setGsCallbackUrl(res.data.gosentepay.callbackUrl);
        setGsBaseUrl(res.data.gosentepay.baseUrl);
        setGsMode(res.data.gosentepay.mode);
        setGsSecretKey(res.data.gosentepay.hasSecretKey ? SECRET_MASK : '');
      }
      const okMsg = res.message || 'GosentePay Connected - Working';
      setGsStatusOk(true);
      setGsStatusMsg(okMsg);
      onNotify(okMsg);
    } finally {
      setGsTesting(false);
    }
  };

  const handleUploadSiteLogo = async (file: File | null) => {
    if (!file || logoUploading) return;
    setLogoUploading(true);
    setLogoUploadStatus('Compressing logo to WebP (<=80KB, 300px) & uploading to R2...');
    try {
      const uploadedUrl = await uploadLargeFile(file, 'logo', (pct, _loaded, _total, meta) => {
        setLogoUploadStatus(meta?.bannerText || `Uploading logo: ${pct}%`);
      });
      if (uploadedUrl) {
        const syncRes = await updateState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            logoUrl: uploadedUrl,
          },
        }));
        if (syncRes && !syncRes.ok) {
          setLogoUploadStatus(`Error saving logo metadata to R2: ${syncRes.error || 'Write failed'}`);
          return;
        }
        setLogoUploadStatus('Site logo compressed to WebP & saved live on R2!');
        onNotify('Saved Live! Site logo updated on R2.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logo upload failed.';
      setLogoUploadStatus(`Error: ${msg}`);
      onNotify(msg);
    } finally {
      setLogoUploading(false);
      if (logoFileRef.current) logoFileRef.current.value = '';
    }
  };

  const saveSocialPlatforms = async () => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        whatsappUrl: setWhatsappUrl.trim(),
        telegramUrl: setTelegramUrl.trim(),
        youtubeUrl: setYoutubeUrl.trim(),
        facebookUrl: setFacebookUrl.trim(),
        tiktokUrl: setTiktokUrl.trim(),
        socialLinks: setSocialLinks.trim(),
      },
    }));
    if (syncRes && !syncRes.ok) return;
    onNotify('Saved Live! All 5 social & community links updated.');
  };

  const saveSingleSocialPlatform = async (
    field: 'whatsappUrl' | 'telegramUrl' | 'youtubeUrl' | 'facebookUrl' | 'tiktokUrl',
    label: string,
    value: string
  ) => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        [field]: value.trim(),
      },
    }));
    if (syncRes && !syncRes.ok) return;
    onNotify(`Saved Live! ${label} link updated.`);
  };

  const savePosterSettings = async () => {
    const syncRes = await updateState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        showPosterLabel: setShowPosterLabel,
        showPosterRating: setShowPosterRating,
        showPosterSocialBar: setShowPosterSocialBar,
        showPosterYear: setShowPosterYear,
        showPosterActors: setShowPosterActors,
        showPosterDescription: setShowPosterDescription,
      },
    }));
    if (syncRes && !syncRes.ok) return;
    onNotify('Saved Live! Poster display settings updated.');
  };

  const saveSettings = async () => {
    const parsedGenres = parseGenreLine(setGenreLine);
    const cleanGenreLine =
      parsedGenres.length > 0 ? parsedGenres.join(', ') : DEFAULT_GENRE_LINE;
    const syncedGenres = parseGenreLine(cleanGenreLine);
    const parsedCategories = parseCategoryLine(setCategoryLine);
    const cleanCategoryLine =
      parsedCategories.length > 0 ? parsedCategories.join(', ') : DEFAULT_CATEGORY_LINE;
    const syncedCategories = parseCategoryLine(cleanCategoryLine);
    setSetGenreLine(cleanGenreLine);
    setSetCategoryLine(cleanCategoryLine);

    const syncRes = await updateState((prev) => ({
      ...prev,
      categories: syncedCategories.map((name, idx) => ({ id: `cat_${idx}`, name })),
      genres: syncedGenres.map((name, idx) => ({ id: `gen_${idx}`, name })),
      settings: {
        ...prev.settings,
        appName: setAppName.trim() || 'VJ EMMA - TRUE LIGHT PRODUCTION',
        genreLine: cleanGenreLine,
        categoryLine: cleanCategoryLine,
        r2Endpoint: r2PublicUrl.trim() || prev.settings.r2Endpoint,
        whatsappKey: '',
        socialLinks: setSocialLinks.trim(),
        whatsappUrl: setWhatsappUrl.trim(),
        telegramUrl: setTelegramUrl.trim(),
        youtubeUrl: setYoutubeUrl.trim(),
        facebookUrl: setFacebookUrl.trim(),
        tiktokUrl: setTiktokUrl.trim(),
        priceWeekly: Number(setPriceWeekly) || 5000,
        priceMonthly: Number(setPriceMonthly) || 15000,
        priceVip: Number(setPriceVip) || 30000,
        priceVvip: Number(setPriceVvip) || 50000,
        showPosterLabel: setShowPosterLabel,
        showPosterRating: setShowPosterRating,
        showPosterSocialBar: setShowPosterSocialBar,
        showPosterYear: setShowPosterYear,
        showPosterActors: setShowPosterActors,
        showPosterDescription: setShowPosterDescription,
      },
    }));
    if (syncRes && !syncRes.ok) return;
    onNotify('Saved Live! Settings published to R2.');
  };

  const handleSaveAdminCredentials = async () => {
    if (!state.isAdminLoggedIn) {
      onNotify('Only Admin can change the Admin password.');
      return;
    }
    if (!cpNew || cpNew.length < 6) {
      onNotify('New password must be at least 6 characters.');
      return;
    }
    if (cpNew !== cpConfirm) {
      onNotify('New passwords do not match.');
      return;
    }

    const res = await updateAdminPassword(cpNew);
    if (!res.ok) {
      onNotify(res.error || 'Could not update Admin password.');
      return;
    }

    setCpNew('');
    setCpConfirm('');
    onNotify('Saved Live! Admin password updated securely.');
  };

  /* --- CLIENTS / USERS & WALLET HANDLERS --- */
  const getPlanPricing = (planName: string) => {
    const matched = configuredPaymentPlans.find(
      (p) => p.name.toLowerCase() === planName.toLowerCase()
    );
    if (matched) {
      return { amount: Number(matched.price), days: Number(matched.days) };
    }
    if (planName.toLowerCase().includes('vvip')) {
      return { amount: Number(state.settings.priceVvip || 50000), days: 30 };
    }
    if (planName.toLowerCase() === 'weekly') {
      return { amount: Number(state.settings.priceWeekly || 5000), days: 7 };
    }
    if (planName.toLowerCase() === 'vip') {
      return { amount: Number(state.settings.priceVip || 30000), days: 30 };
    }
    return { amount: Number(state.settings.priceMonthly || 15000), days: 30 };
  };

  const approveUser = async (userId: string, overridePlan?: string) => {
    if (busyClientId) return;
    const target = state.users.find((u) => u.id === userId);
    if (!target) return;

    const chosenPlan: string =
      overridePlan ||
      target.pendingPlan ||
      target.plan ||
      configuredPaymentPlans[0]?.name ||
      'Monthly';
    const { days: fallbackDays } = getPlanPricing(chosenPlan);
    const days = Math.max(1, Number(target.pendingDays || fallbackDays || 1));

    if (!onApprovePaymentRequest) {
      onNotify('Payment requests handler unavailable.');
      return;
    }

    setBusyClientId(userId);
    try {
      const res = await onApprovePaymentRequest(userId, chosenPlan);
      if (res.ok) {
        onNotify(`Approved ${target.phone} (${chosenPlan} · ${days} ${days === 1 ? 'Day' : 'Days'}).`);
      } else {
        onNotify(`Error: ${res.error || 'Could not approve client.'}`);
      }
    } finally {
      setBusyClientId(null);
    }
  };

  const blockUser = async (userId: string) => {
    if (busyClientId) return;
    const target = state.users.find((u) => u.id === userId);
    if (!target) return;

    if (!onBlockPaymentRequest) {
      onNotify('Payment requests handler unavailable.');
      return;
    }

    setBusyClientId(userId);
    try {
      const res = await onBlockPaymentRequest(userId);
      if (res.ok) {
        onNotify(`Blocked ${target.phone}.`);
      } else {
        onNotify(`Error: ${res.error || 'Could not block client.'}`);
      }
    } finally {
      setBusyClientId(null);
    }
  };

  const deleteUser = async (userId: string) => {
    if (busyClientId) return;
    const target = state.users.find((u) => u.id === userId);
    if (!target) return;

    if (!onDeletePaymentRequest) {
      onNotify('Payment requests handler unavailable.');
      return;
    }

    setBusyClientId(userId);
    try {
      const res = await onDeletePaymentRequest(userId);
      if (res.ok) {
        onNotify(`Deleted payment request ${target.phone}.`);
      } else {
        onNotify(`Error: ${res.error || 'Could not delete row.'}`);
      }
    } finally {
      setBusyClientId(null);
    }
  };

  const addManualClient = async () => {
    if (isAddingManualClient) return;
    const name = newClientName.trim();
    const phone = newClientPhone.trim();
    const email = newClientEmail.trim();
    if (!phone) {
      onNotify('Enter Client Phone number.');
      return;
    }
    const { amount, days } = getPlanPricing(newClientPlan);
    const validDays = Math.max(1, Number(days || 1));

    if (!onAddManualPaymentRequest) {
      onNotify('Payment requests handler unavailable.');
      return;
    }

    setIsAddingManualClient(true);
    try {
      const res = await onAddManualPaymentRequest({
        name: name || undefined,
        phone,
        email,
        plan: newClientPlan,
        amount,
        days: validDays,
      });
      if (res.ok) {
        setNewClientName('');
        setNewClientPhone('');
        setNewClientEmail('');
        onNotify(
          `Approved ${name || phone} (${newClientPlan} · ${validDays} ${validDays === 1 ? 'Day' : 'Days'})${res.ref ? ` · Ref: ${res.ref}` : ''}.`
        );
      } else {
        onNotify(`Error: ${res.error || 'Could not add manual payment.'}`);
      }
    } finally {
      setIsAddingManualClient(false);
    }
  };

  const adjustWallet = async (mode: 'add' | 'withdraw') => {
    const raw = Number(walletAdjAmount);
    if (!raw || raw <= 0) {
      onNotify('Enter a valid UGX amount.');
      return;
    }
    const delta = mode === 'add' ? raw : -raw;
    const syncRes = await updateState((prev) => ({
      ...prev,
      wallet: Math.max(0, prev.wallet + delta),
      walletTransactions: [
        {
          id: 'tx_' + Date.now(),
          phone: 'Admin',
          email: walletAdjNote.trim() || (mode === 'add' ? 'Manual Deposit' : 'Manual Payout'),
          plan: mode === 'add' ? 'Wallet Deposit' : 'Wallet Withdrawal',
          amount: delta,
          method: 'Admin Wallet Adjustment',
          status: 'adjustment',
          createdAt: Date.now(),
        },
        ...(prev.walletTransactions || []),
      ],
    }));
    if (syncRes && !syncRes.ok) return;
    setWalletAdjAmount('');
    setWalletAdjNote('');
    onNotify(mode === 'add' ? 'Saved Live! Wallet credited.' : 'Saved Live! Wallet withdrawn.');
  };

  const refreshAdminRequests = async () => {
    setLoadingRequests(true);
    try {
      const requestsList = await fetchMovieRequestsApi();
      await updateState((prev) => ({ ...prev, requests: requestsList }));
    } finally {
      setLoadingRequests(false);
    }
  };

  const handleUpdateRequestStatus = async (reqId: string, status: MovieRequestStatus) => {
    if (busyRequestId) return;
    setBusyRequestId(reqId);
    try {
      const res = await adminUpdateMovieRequestApi(reqId, status);
      if (!res.ok) {
        onNotify(res.error || 'ERROR updating request in R2.');
        return;
      }
      if (Array.isArray(res.requests)) {
        await updateState((prev) => ({ ...prev, requests: res.requests }));
      }
      onNotify(
        status === 'added'
          ? 'Saved Live! Marked Added ✅ & requester notified!'
          : `Saved Live! Marked ${status === 'working' ? 'Working On It' : 'Pending'}.`
      );
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleDeleteMovieRequest = async (reqId: string) => {
    if (busyRequestId) return;
    setBusyRequestId(reqId);
    try {
      const res = await adminDeleteMovieRequestApi(reqId);
      if (!res.ok) {
        onNotify(res.error || 'ERROR deleting request from R2.');
        return;
      }
      await updateState((prev) => ({
        ...prev,
        requests: res.requests || (prev.requests || []).filter((r) => r.id !== reqId),
      }));
      onNotify('Saved Live! Movie request deleted.');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleAdminDeleteComment = async (itemId: string, commentId: string | undefined, idx: number) => {
    const busyKey = `${itemId}_${commentId || idx}`;
    if (busyCommentKey) return;
    setBusyCommentKey(busyKey);
    try {
      const res = await adminDeleteCommentApi(itemId, commentId, idx);
      if (!res.ok) {
        onNotify(res.error || 'ERROR deleting comment from R2.');
        return;
      }
      await updateState((prev) => ({
        ...prev,
        comments: {
          ...prev.comments,
          [itemId]: res.comments || [],
        },
      }));
      onNotify('Saved Live! Comment deleted from R2.');
    } finally {
      setBusyCommentKey(null);
    }
  };

  const switchAdminTab = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab === 'clients') {
      onRefreshPaymentRequests?.();
    }
    if (tab === 'requests') {
      void refreshAdminRequests();
    }
    if (tab === 'settings') {
      void loadIntegrationsIntoForm();
    }
    if (tab === 'settings' || tab === 'categories') {
      setSetAppName(state.settings.appName);
      setSetGenreLine(
        state.settings.genreLine !== undefined ? state.settings.genreLine : DEFAULT_GENRE_LINE
      );
      setSetCategoryLine(
        state.settings.categoryLine !== undefined ? state.settings.categoryLine : DEFAULT_CATEGORY_LINE
      );
      setSetSocialLinks(state.settings.socialLinks);
      setSetYoutubeUrl(state.settings.youtubeUrl || '');
      setSetFacebookUrl(state.settings.facebookUrl || '');
      setSetTiktokUrl(state.settings.tiktokUrl || '');
      setSetPriceWeekly(String(state.settings.priceWeekly || 5000));
      setSetPriceMonthly(String(state.settings.priceMonthly || 15000));
      setSetPriceVip(String(state.settings.priceVip || 30000));
      setSetPriceVvip(String(state.settings.priceVvip || 50000));
      setSetShowPosterLabel(state.settings.showPosterLabel !== false);
      setSetShowPosterRating(state.settings.showPosterRating !== false);
      setSetShowPosterSocialBar(state.settings.showPosterSocialBar !== false);
      setSetShowPosterYear(state.settings.showPosterYear !== false);
      setSetShowPosterActors(state.settings.showPosterActors !== false);
      setSetShowPosterDescription(state.settings.showPosterDescription !== false);
    }
  };

  const inputCls =
    'w-full min-h-[42px] rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-2 text-sm text-white placeholder-white/40 focus:border-[#d4af37] focus:outline-none';
  const labelCls = 'mb-1.5 block text-xs font-bold text-[#f0cf65]';

  return (
    <div className="px-4 py-5">
      {/* ADMIN TOP BAR */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d4af37] bg-gradient-to-br from-[#1b0b2e] to-[#0f0d16] p-4">
        <div>
          <div className="font-display text-base font-black text-[#d4af37]">ADMIN PANEL</div>
          <div className="text-xs text-[#b0aab8]">
            {state.currentUser
              ? `${state.currentUser.phone} · ${state.currentUser.email}`
              : 'Admin Active'}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={checkingUpdates}
            onClick={async () => {
              if (checkingUpdates) return;
              setCheckingUpdates(true);
              try {
                if (onCheckForUpdates) {
                  const res = await onCheckForUpdates();
                  onNotify(
                    res.ok
                      ? res.message || 'Update signal sent! All online users get the latest site.'
                      : res.error || 'Could not check for updates.'
                  );
                } else {
                  const res = await triggerAdminCheckUpdates();
                  await clearOldCachesAndCheckUpdates(false);
                  const buildCheck = await checkForAppBuildUpdate();
                  if (!res.ok) {
                    onNotify(res.error || 'Could not check for updates.');
                  } else if (buildCheck.updateAvailable) {
                    onNotify('New update available - Refreshing site!');
                    await clearOldCachesAndCheckUpdates(true);
                    window.location.reload();
                  } else {
                    onNotify(res.message || 'Update signal sent! All online users get the latest site.');
                  }
                }
              } finally {
                setCheckingUpdates(false);
              }
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-400/70 bg-emerald-600/90 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
            <span>{checkingUpdates ? 'Checking...' : 'Check for Updates'}</span>
          </button>
          <button
            type="button"
            onClick={onViewSite}
            className="min-h-[40px] rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-3.5 py-2 text-xs font-bold text-white"
          >
            View Site
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[40px] rounded-lg bg-[#b71c1c] px-3.5 py-2 text-xs font-bold text-white"
          >
            Logout
          </button>
        </div>
      </div>

      {/* DASHBOARD METRICS (CLICKABLE SHORTCUTS TO WALLET, CLIENTS/USERS, MEDIA) */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => switchAdminTab('wallet')}
          className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-3.5 text-left transition-colors hover:border-[#d4af37]"
        >
          <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Wallet</div>
          <div className="mt-1 text-xl font-black text-[#d4af37] tabular-nums">
            UGX {Number(state.wallet || 0).toLocaleString()}
          </div>
          <div className="mt-0.5 text-[10px] font-semibold text-white/60">Open Wallet →</div>
        </button>
        <button
          type="button"
          onClick={() => switchAdminTab('clients')}
          className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-3.5 text-left transition-colors hover:border-[#d4af37]"
        >
          <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Clients</div>
          <div className="mt-1 text-xl font-black text-[#d4af37] tabular-nums">
            {approvedClientsCount || state.clients || 0}
          </div>
          <div className="mt-0.5 text-[10px] font-semibold text-amber-300">
            {pendingClientsCount > 0 ? `${pendingClientsCount} Pending Approval` : 'Manage Clients →'}
          </div>
        </button>
        <button
          type="button"
          onClick={() => switchAdminTab('clients')}
          className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-3.5 text-left transition-colors hover:border-[#d4af37]"
        >
          <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Users</div>
          <div className="mt-1 text-xl font-black text-[#d4af37] tabular-nums">
            {state.users.length}
          </div>
          <div className="mt-0.5 text-[10px] font-semibold text-white/60">
            {blockedClientsCount} Blocked · Manage →
          </div>
        </button>
        <button
          type="button"
          onClick={() => switchAdminTab('media')}
          className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-3.5 text-left transition-colors hover:border-[#d4af37]"
        >
          <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Media</div>
          <div className="mt-1 text-xl font-black text-[#d4af37] tabular-nums">{mediaTotal}</div>
          <div className="mt-0.5 text-[10px] font-semibold text-white/60">All Media →</div>
        </button>
      </div>

      {/* OVERVIEW BAR */}
      <button
        type="button"
        onClick={() => switchAdminTab('overview')}
        className="mb-4 block w-full rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4 text-left transition-colors hover:border-[#d4af37]"
      >
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="font-display text-sm font-extrabold text-[#d4af37]">Overview</h3>
          <span className="text-[11px] font-bold text-[#f0cf65]">Open Full Overview →</span>
        </div>
        <p className="text-xs text-[#b0aab8] tabular-nums">
          Movies: {state.movies.length} | Banners: {state.banners.length} | Series Seasons:{' '}
          {state.seasons.length} | Episodes: {state.episodes.length} | Live TV:{' '}
          {state.liveTvChannels?.length || 0} | Genres: {oneLineGenres.length}
        </p>
      </button>

      {/* ONE TAB AT A TIME IN ADMIN */}
      <div className="mb-4 flex gap-1.5 overflow-x-auto border-b border-[#d4af37]/30 pb-2.5">
        {(
          [
            ['overview', 'Overview'],
            ['wallet', 'Wallet'],
            ['clients', pendingClientsCount > 0 ? `Clients/Users (${pendingClientsCount})` : 'Clients/Users'],
            ['media', 'Media'],
            ['movies', 'Movies'],
            ['banners', 'Banners'],
            ['series', 'Series'],
            ['livetv', 'Live TV'],
            ['categories', 'Genres / Categories'],
            ['requests', pendingRequestsCount > 0 ? `Requests (${pendingRequestsCount})` : 'Requests'],
            ['comments', totalCommentsCount > 0 ? `Comments (${totalCommentsCount})` : 'Comments'],
            ['settings', 'Settings'],
          ] as [AdminTab, string][]
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => switchAdminTab(tabKey)}
            className={`min-h-[42px] shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-2 text-xs font-bold transition-colors ${
              activeTab === tabKey
                ? 'border-[#d4af37] bg-[#d4af37] text-black'
                : 'border-[#6a0dad]/45 bg-[#111018] text-[#b0aab8] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 0A: OVERVIEW SPACE */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Platform Overview
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Wallet Balance</div>
                <div className="mt-1 text-lg font-black text-[#d4af37] tabular-nums">
                  UGX {Number(state.wallet || 0).toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Active Clients</div>
                <div className="mt-1 text-lg font-black text-emerald-400 tabular-nums">
                  {approvedClientsCount}
                </div>
              </div>
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Pending Approvals</div>
                <div className="mt-1 text-lg font-black text-amber-300 tabular-nums">
                  {pendingClientsCount}
                </div>
              </div>
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Blocked Users</div>
                <div className="mt-1 text-lg font-black text-rose-400 tabular-nums">
                  {blockedClientsCount}
                </div>
              </div>
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Total Media</div>
                <div className="mt-1 text-lg font-black text-white tabular-nums">{mediaTotal}</div>
              </div>
              <div className="rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="text-[11px] font-bold uppercase text-[#b0aab8]">Live TV Channels</div>
                <div className="mt-1 text-lg font-black text-[#f0cf65] tabular-nums">
                  {state.liveTvChannels?.length || 0}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => switchAdminTab('clients')}
                className="min-h-[42px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
              >
                Approve / Block Clients
              </button>
              <button
                type="button"
                onClick={() => switchAdminTab('wallet')}
                className="min-h-[42px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-xs font-bold text-white"
              >
                Manage Wallet
              </button>
              <button
                type="button"
                onClick={() => switchAdminTab('media')}
                className="min-h-[42px] rounded-lg border border-[#d4af37] bg-[#1a132b] px-4 py-2 text-xs font-bold text-[#f0cf65]"
              >
                Browse All Media
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 0B: WALLET SPACE */}
      {activeTab === 'wallet' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
              Admin Wallet
            </h3>
            <div className="mb-4 text-3xl font-black text-white tabular-nums">
              UGX {Number(state.wallet || 0).toLocaleString()}
            </div>

            <div className="space-y-3 border-t border-white/10 pt-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Amount (UGX)</label>
                  <input
                    type="number"
                    value={walletAdjAmount}
                    onChange={(e) => setWalletAdjAmount(e.target.value)}
                    placeholder="e.g. 15000"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Note / Reason</label>
                  <input
                    type="text"
                    value={walletAdjNote}
                    onChange={(e) => setWalletAdjNote(e.target.value)}
                    placeholder="e.g. Manual Cash / Withdraw"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => adjustWallet('add')}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
                >
                  + Add to Wallet
                </button>
                <button
                  type="button"
                  onClick={() => adjustWallet('withdraw')}
                  className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                >
                  Withdraw / Deduct
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Wallet Transactions ({state.walletTransactions?.length || 0})
            </h3>
            {!state.walletTransactions || state.walletTransactions.length === 0 ? (
              <p className="text-xs text-[#b0aab8]">No payment transactions yet.</p>
            ) : (
              <div className="space-y-2">
                {state.walletTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white">
                        {tx.plan} · {tx.phone}
                      </div>
                      <div className="text-xs text-[#b0aab8]">
                        {tx.method} · {tx.email} · {new Date(tx.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-black text-[#d4af37] tabular-nums">
                        {tx.amount >= 0 ? `+UGX ${tx.amount.toLocaleString()}` : `-UGX ${Math.abs(tx.amount).toLocaleString()}`}
                      </div>
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          tx.status === 'completed'
                            ? 'bg-emerald-900/70 text-emerald-300'
                            : tx.status === 'pending'
                            ? 'bg-amber-900/70 text-amber-300'
                            : 'bg-[#6a0dad]/60 text-[#f0cf65]'
                        }`}
                      >
                        {tx.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 0C: CLIENTS & USERS (APPROVE / BLOCK / DELETE) */}
      {activeTab === 'clients' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Add Manual Payment
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className={labelCls}>Client Name</label>
                <input
                  type="text"
                  value={newClientName}
                  onChange={(e) => setNewClientName(e.target.value)}
                  placeholder="Full Name"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Client Phone</label>
                <input
                  type="tel"
                  value={newClientPhone}
                  onChange={(e) => setNewClientPhone(e.target.value)}
                  placeholder="+2567XXXXXXXX"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Client Email (Optional)</label>
                <input
                  type="email"
                  value={newClientEmail}
                  onChange={(e) => setNewClientEmail(e.target.value)}
                  placeholder="client@example.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Subscription Plan</label>
                <select
                  value={newClientPlan}
                  onChange={(e) => setNewClientPlan(e.target.value)}
                  className={inputCls}
                >
                  {configuredPaymentPlans.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name} — UGX {Number(p.price).toLocaleString()} ({p.days}{' '}
                      {p.days === 1 ? 'Day' : 'Days'})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="button"
              disabled={isAddingManualClient}
              onClick={addManualClient}
              className="mt-3 min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black disabled:opacity-60"
            >
              {isAddingManualClient ? 'Saving...' : 'Add Manual Payment'}
            </button>
          </div>

          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                  Clients / Payment Requests ({state.users.length})
                </h3>
                <p className="text-[11px] text-[#b0aab8]">
                  Loaded live from server (<span className="font-bold text-white">payment_requests</span>, newest first)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onRefreshPaymentRequests && (
                  <button
                    type="button"
                    disabled={isRefreshingClients}
                    onClick={() => {
                      setIsRefreshingClients(true);
                      Promise.resolve(onRefreshPaymentRequests()).finally(() =>
                        setIsRefreshingClients(false)
                      );
                    }}
                    className="min-h-[38px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#f0cf65] disabled:opacity-60"
                  >
                    {isRefreshingClients ? 'Loading...' : 'Refresh'}
                  </button>
                )}
                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Search name, phone, ref or email..."
                  className="min-h-[38px] w-full rounded-lg border border-[#6a0dad]/60 bg-[#08070c] px-3 py-1.5 text-xs text-white placeholder-white/40 sm:w-56"
                />
              </div>
            </div>

            {paymentRequestsError && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/70 bg-rose-950/60 p-3 text-xs font-semibold text-rose-200">
                <span>Payment requests error: {paymentRequestsError}</span>
                {onRefreshPaymentRequests && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsRefreshingClients(true);
                      Promise.resolve(onRefreshPaymentRequests()).finally(() =>
                        setIsRefreshingClients(false)
                      );
                    }}
                    className="rounded border border-rose-300/60 bg-rose-900/80 px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            <div className="mb-3 flex flex-wrap gap-2">
              {(
                [
                  ['all', `All (${state.users.length})`],
                  ['pending', `Pending (${pendingClientsCount})`],
                  ['approved', `Approved (${approvedClientsCount})`],
                  ['blocked', `Blocked (${blockedClientsCount})`],
                ] as const
              ).map(([filterKey, filterLabel]) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setClientFilter(filterKey)}
                  className={`min-h-[36px] rounded-lg border px-3 py-1 text-xs font-bold ${
                    clientFilter === filterKey
                      ? 'border-[#d4af37] bg-[#d4af37] text-black'
                      : 'border-[#6a0dad]/45 bg-[#0a090f] text-[#b0aab8]'
                  }`}
                >
                  {filterLabel}
                </button>
              ))}
            </div>

            {state.users.length === 0 ? (
              <p className="text-xs text-[#b0aab8]">
                No payment records yet. Verified GosentePay / IntesaPay orders and Admin-activated clients appear here newest-first.
              </p>
            ) : (
              <div className="space-y-2.5">
                {state.users
                  .filter((u) => {
                    const st = u.status || (u.subscribed ? 'approved' : 'pending');
                    const matchesFilter = clientFilter === 'all' || st === clientFilter;
                    const q = clientSearch.trim().toLowerCase();
                    const matchesQuery =
                      !q ||
                      (u.name || '').toLowerCase().includes(q) ||
                      (u.ref || '').toLowerCase().includes(q) ||
                      u.phone.toLowerCase().includes(q) ||
                      u.email.toLowerCase().includes(q);
                    return matchesFilter && matchesQuery;
                  })
                  .map((u) => {
                    const userStatus = u.status || (u.subscribed ? 'approved' : 'pending');
                    const isExpired = Boolean(
                      userStatus !== 'blocked' &&
                        u.subscribed &&
                        u.expiry > 0 &&
                        u.expiry <= Date.now()
                    );
                    const badgeLabel = isExpired ? 'expired' : userStatus;
                    return (
                      <div
                        key={u.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-white">
                              {u.name ? `${u.name} · ${u.phone}` : u.phone}
                            </span>
                            {u.ref && (
                              <span className="rounded border border-[#d4af37]/40 bg-[#1a1326] px-2 py-0.5 font-mono text-[10px] font-black text-[#ffcc00]">
                                Ref: {u.ref}
                              </span>
                            )}
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                userStatus === 'blocked'
                                  ? 'bg-rose-900/80 text-rose-200'
                                  : isExpired
                                  ? 'bg-amber-900/80 text-amber-200'
                                  : userStatus === 'approved' && u.subscribed
                                  ? 'bg-emerald-900/80 text-emerald-200'
                                  : 'bg-amber-900/80 text-amber-200'
                              }`}
                            >
                              {badgeLabel}
                            </span>
                          </div>
                          <div className="truncate text-xs text-[#b0aab8]">{u.email}</div>
                          <div className="mt-0.5 text-[11px] text-[#e0d8ef]">
                            {u.subscribed && u.plan
                              ? `Plan: ${u.plan} · ${isExpired ? 'Expired' : 'Expires'} ${new Date(u.expiry).toLocaleString()}`
                              : u.pendingPlan
                              ? `Requested: ${u.pendingPlan} (UGX ${Number(u.pendingAmount || 0).toLocaleString()})`
                              : 'Not Subscribed'}
                            {u.paymentMethod ? ` · ${u.paymentMethod}` : ''}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyClientId === u.id}
                            onClick={() => approveUser(u.id)}
                            className="min-h-[40px] rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white disabled:opacity-50"
                          >
                            {busyClientId === u.id ? 'Saving...' : 'Approve'}
                          </button>
                          {userStatus !== 'blocked' ? (
                            <button
                              type="button"
                              disabled={busyClientId === u.id}
                              onClick={() => blockUser(u.id)}
                              className="min-h-[40px] rounded-md border border-amber-400/70 bg-amber-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                            >
                              Block
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyClientId === u.id}
                              onClick={() => approveUser(u.id)}
                              className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#f0cf65] disabled:opacity-50"
                            >
                              Unblock
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyClientId === u.id}
                            onClick={() => deleteUser(u.id)}
                            className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 0D: MEDIA LIBRARY SPACE */}
      {activeTab === 'media' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              All Media Library ({mediaTotal} items)
            </h3>
            <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => switchAdminTab('movies')}
                className="rounded-lg border border-[#6a0dad]/50 bg-[#0a090f] p-3 text-left"
              >
                <div className="text-[11px] font-bold text-[#b0aab8]">Movies</div>
                <div className="text-lg font-black text-[#d4af37]">{state.movies.length}</div>
              </button>
              <button
                type="button"
                onClick={() => switchAdminTab('banners')}
                className="rounded-lg border border-[#6a0dad]/50 bg-[#0a090f] p-3 text-left"
              >
                <div className="text-[11px] font-bold text-[#b0aab8]">Banners</div>
                <div className="text-lg font-black text-[#d4af37]">{state.banners.length}</div>
              </button>
              <button
                type="button"
                onClick={() => switchAdminTab('series')}
                className="rounded-lg border border-[#6a0dad]/50 bg-[#0a090f] p-3 text-left"
              >
                <div className="text-[11px] font-bold text-[#b0aab8]">Episodes</div>
                <div className="text-lg font-black text-[#d4af37]">{state.episodes.length}</div>
              </button>
              <button
                type="button"
                onClick={() => switchAdminTab('livetv')}
                className="rounded-lg border border-[#6a0dad]/50 bg-[#0a090f] p-3 text-left"
              >
                <div className="text-[11px] font-bold text-[#b0aab8]">Live TV</div>
                <div className="text-lg font-black text-[#d4af37]">{state.liveTvChannels?.length || 0}</div>
              </button>
            </div>

            <div className="space-y-2">
              {state.movies.map((m) => (
                <div
                  key={`med-m-${m.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <AdminThumb srcRef={m.poster} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-white">{m.title}</div>
                      <div className="text-xs text-[#b0aab8]">
                        Movie · {m.video ? 'Video Attached' : 'No Video'} · {m.poster ? 'Poster Set' : 'No Poster'}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => startEditMovie(m.id)}
                      className="min-h-[38px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1 text-xs font-bold text-[#d4af37]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteMovie(m.id)}
                      className="min-h-[38px] rounded-md bg-[#b71c1c] px-3 py-1 text-xs font-bold text-white"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}

              {(state.liveTvChannels || []).map((ch) => (
                <div
                  key={`med-tv-${ch.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <AdminThumb srcRef={ch.poster} className="h-12 w-16" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-white">{ch.name}</div>
                      <div className="truncate text-xs text-[#b0aab8]">Live TV · {ch.streamUrl}</div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => startEditTvChannel(ch.id, 'livetv')}
                      className="min-h-[38px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1 text-xs font-bold text-[#d4af37]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTvChannel(ch.id)}
                      className="min-h-[38px] rounded-md bg-[#b71c1c] px-3 py-1 text-xs font-bold text-white"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: MOVIES */}
      {activeTab === 'movies' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                {editMovieId ? `Edit Poster / Movie: ${movieTitle}` : 'Put New Poster / Movie'}
              </h3>
              <button
                type="button"
                onClick={resetMovieForm}
                className="min-h-[38px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-white"
              >
                + Put New Poster
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className={labelCls}>Title</label>
                <input
                  type="text"
                  value={movieTitle}
                  onChange={(e) => setMovieTitle(e.target.value)}
                  placeholder="Movie title"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Year</label>
                  <input
                    type="number"
                    value={movieYear}
                    onChange={(e) => setMovieYear(e.target.value)}
                    placeholder="2026"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Duration / Time</label>
                  <input
                    type="text"
                    value={movieDuration}
                    onChange={(e) => setMovieDuration(e.target.value)}
                    placeholder="e.g. 1h 45m"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Rating</label>
                  <input
                    type="text"
                    value={movieRating}
                    onChange={(e) => setMovieRating(e.target.value)}
                    placeholder="e.g. 4.9"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#f0cf65]">
                    Genres ({availableMovieGenreChoices.length} Options · Searchable Multi-Select)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAddGenreBox((v) => !v)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#d4af37]/70 bg-[#1c102e] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#2a1747]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add New Genre</span>
                  </button>
                </div>
                {showAddGenreBox && (
                  <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#d4af37]/60 bg-[#140e22] p-2.5">
                    <input
                      type="text"
                      value={newGenreInput}
                      onChange={(e) => setNewGenreInput(e.target.value)}
                      placeholder="Type new genre (e.g. Afro-Action)"
                      className={`${inputCls} flex-1 min-w-[180px]`}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const saved = await handleAddAndSaveNewGenre(newGenreInput, true);
                        if (saved) {
                          setNewGenreInput('');
                          setShowAddGenreBox(false);
                        }
                      }}
                      className="min-h-[40px] rounded-lg bg-[#d4af37] px-3.5 py-2 text-xs font-black text-black"
                    >
                      Save Genre
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddGenreBox(false);
                        setNewGenreInput('');
                      }}
                      className="min-h-[40px] rounded-lg border border-white/20 px-3 py-2 text-xs font-bold text-white/80"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <SearchableMultiSelect
                  idPrefix="mov-gen"
                  placeholder="Search 50 genres (e.g. Action, Sci-Fi, Kung Fu)..."
                  options={availableMovieGenreChoices}
                  selected={selectedMovieGenres}
                  onToggle={toggleMovieGenre}
                />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#f0cf65]">
                    Categories ({availableMovieCategoryChoices.length} Options · Searchable Multi-Select)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAddCategoryBox((v) => !v)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#d4af37]/70 bg-[#1c102e] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#2a1747]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add New Category</span>
                  </button>
                </div>
                {showAddCategoryBox && (
                  <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#d4af37]/60 bg-[#140e22] p-2.5">
                    <input
                      type="text"
                      value={newCategoryInput}
                      onChange={(e) => setNewCategoryInput(e.target.value)}
                      placeholder="Type new category (e.g. Luo Classics)"
                      className={`${inputCls} flex-1 min-w-[180px]`}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const saved = await handleAddAndSaveNewCategory(newCategoryInput, true);
                        if (saved) {
                          setNewCategoryInput('');
                          setShowAddCategoryBox(false);
                        }
                      }}
                      className="min-h-[40px] rounded-lg bg-[#d4af37] px-3.5 py-2 text-xs font-black text-black"
                    >
                      Save Category
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddCategoryBox(false);
                        setNewCategoryInput('');
                      }}
                      className="min-h-[40px] rounded-lg border border-white/20 px-3 py-2 text-xs font-bold text-white/80"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                <SearchableMultiSelect
                  idPrefix="mov-cat"
                  placeholder="Search categories (e.g. Luo, Nollywood, Heists, 1080p)..."
                  options={availableMovieCategoryChoices}
                  groups={CATEGORY_GROUPS}
                  selected={selectedMovieCategories}
                  onToggle={toggleMovieCategory}
                />
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#f0cf65]">Country</label>
                  <button
                    type="button"
                    onClick={() => setShowAddCountryBox((v) => !v)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#d4af37]/70 bg-[#1c102e] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#2a1747]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>+ Add New Country</span>
                  </button>
                </div>
                <select
                  value={movieCountry}
                  onChange={(e) => setMovieCountry(e.target.value)}
                  className={inputCls}
                >
                  <option value="">-- Select Country --</option>
                  {oneLineCountries.map((countryName) => (
                    <option key={`country-${countryName}`} value={countryName}>
                      {countryName}
                    </option>
                  ))}
                </select>
                {showAddCountryBox && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#d4af37]/60 bg-[#140e22] p-2.5">
                    <input
                      type="text"
                      value={newCountryInput}
                      onChange={(e) => setNewCountryInput(e.target.value)}
                      placeholder="Type new country (e.g. Brazil)"
                      className={`${inputCls} flex-1 min-w-[180px]`}
                    />
                    <button
                      type="button"
                      onClick={() => handleAddAndSaveNewCountry(newCountryInput)}
                      className="min-h-[40px] rounded-lg bg-[#d4af37] px-3.5 py-2 text-xs font-black text-black"
                    >
                      Save Country
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddCountryBox(false);
                        setNewCountryInput('');
                      }}
                      className="min-h-[40px] rounded-lg border border-white/20 px-3 py-2 text-xs font-bold text-white/80"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <BadgeCheckboxGroup selected={movieBadges} onToggle={toggleMovieBadge} />

              <SectionPlacementGroup selected={movieSections} onToggle={toggleMovieSection} />

              <div>
                <label className={labelCls}>
                  Custom Poster Label (Optional) — e.g. VIP
                </label>
                <input
                  type="text"
                  value={movieLabel}
                  onChange={(e) => setMovieLabel(e.target.value)}
                  placeholder="Optional legacy label (use Badges checkboxes above)"
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Actors Names</label>
                <input
                  type="text"
                  value={movieActors}
                  onChange={(e) => setMovieActors(e.target.value)}
                  placeholder="e.g. Okello Moses, Akello Grace, Opiyo Daniel"
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Description</label>
                <textarea
                  value={movieDescription}
                  onChange={(e) => setMovieDescription(e.target.value)}
                  placeholder="Movie description..."
                  className={`${inputCls} min-h-[76px] resize-y`}
                />
              </div>

              <div>
                <label className={labelCls}>Poster Image: Upload / Change Poster + Image Link</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => posterFileRef.current?.click()}
                    className="min-h-[42px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-xs font-extrabold text-white"
                  >
                    Change Poster / Upload Poster
                  </button>
                  <input
                    ref={posterFileRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => handlePosterFileChange(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <span className="text-xs text-[#b0aab8]">
                    {selectedPosterFile?.name || posterFileRef.current?.files?.[0]?.name || 'Or paste image link below'}
                  </span>
                </div>
                <input
                  type="url"
                  value={moviePosterLink}
                  onChange={(e) => {
                    const val = e.target.value;
                    setMoviePosterLink(val);
                    setPosterRemoved(false);
                    setUploadedPosterRef('');
                    setSelectedPosterFile(null);
                    setMoviePosterPreview(val.trim());
                  }}
                  placeholder="Paste Poster image link (https://...)"
                  className={`${inputCls} mt-2`}
                />
                {moviePosterPreview && (
                  <div className="mt-2 flex flex-wrap items-end gap-3">
                    <div className="relative h-[156px] w-[106px] overflow-hidden rounded-lg border border-[#d4af37] bg-[#181228]">
                      <img
                        src={moviePosterPreview}
                        alt="Poster Preview"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <PosterCornerBadges
                        badges={getEffectivePosterBadges({
                          label: movieLabel,
                          badges: movieBadges,
                          category: movieCategory,
                          sections: movieSections,
                        })}
                        hasBottomRating
                      />
                      <div className="absolute inset-x-0 bottom-0 grid grid-cols-3 divide-x divide-white/15 border-t border-[#6a0dad] bg-[#0b0714]/90 py-1 text-center text-[8px] font-bold text-white">
                        <span>Like</span>
                        <span>Share</span>
                        <span>Comment</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={removeMoviePoster}
                      className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Delete Poster
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-[#d4af37]/35 bg-[#0a0812] p-3.5">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
                  Single Movie Video (Auto-Compress + Fast Direct R2 Upload)
                </div>

                {/* AUTO-COMPRESS PRESET SELECTOR */}
                <div className="rounded-lg border border-emerald-500/35 bg-[#081312] p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-300">
                      Auto-Compress Before Upload (Faster on Slow Internet)
                    </span>
                    <span className="text-[10px] font-semibold text-white/60">
                      {VIDEO_COMPRESSION_PRESETS[compressPreset].description}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {(['saver_360p', 'balanced_480p', 'hd_720p', 'off'] as VideoCompressionPreset[]).map((presetKey) => {
                      const active = compressPreset === presetKey;
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          disabled={uploadInProgress}
                          onClick={() => {
                            setCompressPreset(presetKey);
                            saveCompressionPreset(presetKey);
                          }}
                          className={`min-h-[34px] rounded-md border px-2 py-1 text-[11px] font-extrabold transition-colors disabled:opacity-60 ${
                            active
                              ? 'border-emerald-400 bg-emerald-500 text-[#021717]'
                              : 'border-white/15 bg-[#101818] text-white/85 hover:border-emerald-400/60'
                          }`}
                        >
                          {VIDEO_COMPRESSION_PRESETS[presetKey].shortLabel}
                        </button>
                      );
                    })}
                  </div>
                  {isCompressingVideo && (
                    <button
                      type="button"
                      onClick={() => compressAbortRef.current?.abort()}
                      className="mt-2 min-h-[34px] w-full rounded-md border border-amber-400/70 bg-amber-950/50 px-3 py-1 text-[11px] font-extrabold text-amber-200 hover:bg-amber-900/60"
                    >
                      Skip Compression &amp; Upload Original Immediately
                    </button>
                  )}
                </div>

                {/* BUTTON 1: UPLOAD VIDEO FILE FROM PHONE / COMPUTER */}
                <div>
                  <button
                    type="button"
                    disabled={uploadInProgress}
                    onClick={() => {
                      if (selectedVideoFile && uploadErrorText) {
                        void startMovieVideoFileUpload(selectedVideoFile);
                      } else {
                        videoFileRef.current?.click();
                      }
                    }}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border-2 border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white shadow disabled:opacity-60"
                  >
                    <Upload className="h-4 w-4 shrink-0" />
                    <span>
                      {selectedVideoFile && uploadErrorText
                        ? 'RETRY UPLOAD VIDEO FILE FROM PHONE / COMPUTER'
                        : 'UPLOAD VIDEO FILE FROM PHONE / COMPUTER'}
                    </span>
                  </button>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Use if video is on your phone. Goes direct to R2.
                  </p>
                  <input
                    ref={videoFileRef}
                    type="file"
                    accept="video/*,audio/*,.mp4,.mkv,.avi,.mov,.webm,.mp3,.m4v,.flv,.wmv,.3gp,.ts,.ogg,.ogv,.mpeg,.mpg"
                    onChange={(e) => handleVideoFileChange(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </div>

                {/* BUTTON 2: PASTE VIDEO LINK HERE */}
                <div>
                  <button
                    type="button"
                    disabled={uploadInProgress}
                    onClick={handlePasteMovieLink}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-[#d4af37]/70 bg-[#181028] px-4 py-2 text-xs font-extrabold uppercase tracking-wide text-[#f0cf65] hover:bg-[#23163b] disabled:opacity-60"
                  >
                    <Link2 className="h-4 w-4 shrink-0" />
                    <span>PASTE VIDEO LINK HERE</span>
                  </button>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Use if you already uploaded to R2. Paste pub-...r2.dev link.
                  </p>
                  <input
                    ref={movieVideoLinkRef}
                    type="url"
                    value={movieVideoLink}
                    onChange={(e) => {
                      setMovieVideoLink(e.target.value);
                      setUploadedVideoRef('');
                    }}
                    placeholder="https://pub-...r2.dev/..."
                    className={`${inputCls} mt-1.5`}
                  />
                </div>

                {/* OPTIONAL DATA SAVER / 360P LOW-INTERNET VIDEO */}
                <div className="rounded-lg border border-emerald-500/35 bg-[#091214] p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-300">
                      Data Saver / 360p Video (Optional · Fast Low-Internet)
                    </span>
                    <button
                      type="button"
                      disabled={movieDataSaverUploading || uploadInProgress}
                      onClick={() => movieDataSaverFileRef.current?.click()}
                      className="rounded-md border border-emerald-400/70 bg-emerald-700/80 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-600 disabled:opacity-60"
                    >
                      {movieDataSaverUploading
                        ? `Uploading ${movieDataSaverPct}%...`
                        : 'Upload 360p / Low-Data File'}
                    </button>
                    <input
                      ref={movieDataSaverFileRef}
                      type="file"
                      accept="video/*,audio/*,.mp4,.mkv,.avi,.mov,.webm,.mp3,.m4v,.flv,.wmv,.3gp,.ts,.ogg,.ogv,.mpeg,.mpg"
                      onChange={(e) => void handleMovieDataSaverFileUpload(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </div>
                  <input
                    type="url"
                    value={movieDataSaverLink}
                    onChange={(e) => setMovieDataSaverLink(e.target.value)}
                    placeholder="Optional low-MB 360p R2 URL for 2G/3G users..."
                    className={inputCls}
                  />
                  {movieDataSaverStatus && (
                    <div className="mt-1 text-[11px] font-semibold text-emerald-300">
                      {movieDataSaverStatus}
                    </div>
                  )}
                </div>

                {/* OPTIONAL FREE 2-MIN PREVIEW / TRAILER CLIP */}
                <div className="rounded-lg border border-[#d4af37]/40 bg-[#120d1b] p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#facc15]">
                      Free 2-Min Preview / Trailer Clip (Optional)
                    </span>
                    <button
                      type="button"
                      disabled={moviePreviewVideoUploading || uploadInProgress}
                      onClick={() => moviePreviewVideoFileRef.current?.click()}
                      className="rounded-md border border-[#d4af37]/70 bg-[#6a0dad] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#7e17c9] disabled:opacity-60"
                    >
                      {moviePreviewVideoUploading
                        ? `Uploading ${moviePreviewVideoPct}%...`
                        : 'Upload Preview Clip'}
                    </button>
                    <input
                      ref={moviePreviewVideoFileRef}
                      type="file"
                      accept="video/*,.mp4,.webm,.mov,.m4v"
                      onChange={(e) => void handleMoviePreviewVideoFileUpload(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </div>
                  <input
                    type="url"
                    value={moviePreviewVideoLink}
                    onChange={(e) => setMoviePreviewVideoLink(e.target.value)}
                    placeholder="Optional short trailer/preview R2 URL (auto-capped at 2 min)..."
                    className={inputCls}
                  />
                  {moviePreviewVideoStatus && (
                    <div className="mt-1 text-[11px] font-semibold text-[#facc15]">
                      {moviePreviewVideoStatus}
                    </div>
                  )}
                </div>

                {/* UPLOAD PROGRESS BAR */}
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    uploadInProgress
                      ? 'border-[#d4af37] bg-[#140d22] shadow-md shadow-[#6a0dad]/30'
                      : movieUploadPaused
                        ? 'border-amber-500/70 bg-amber-950/20'
                        : uploadErrorText
                          ? 'border-red-500/70 bg-red-950/30'
                          : movieUploadReady
                            ? 'border-emerald-500/60 bg-emerald-950/20'
                            : 'border-[#6a0dad]/45 bg-[#08070d]'
                  }`}
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-white">
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                          uploadInProgress
                            ? 'bg-[#d4af37] animate-pulse'
                            : movieUploadPaused
                              ? 'bg-amber-400'
                              : uploadErrorText
                                ? 'bg-red-500'
                                : movieUploadReady
                                  ? 'bg-emerald-400'
                                  : 'bg-white/30'
                        }`}
                      />
                      <span>
                        {uploadInProgress
                          ? uploadTransferText || formatUploadProgressBanner(uploadPct)
                          : movieUploadPaused
                            ? uploadTransferText || `Paused at ${uploadPct}%`
                            : uploadErrorText
                              ? 'R2 UPLOAD FAILED'
                              : movieUploadReady
                                ? 'VIDEO READY IN R2 — CLICK SAVE MOVIE'
                                : 'SMART 5MB ADAPTIVE R2 UPLOADER (LOW-INTERNET READY)'}
                      </span>
                    </div>
                    {uploadInProgress ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={pauseMovieUpload}
                          className="inline-flex items-center gap-1 rounded bg-amber-600/90 px-2.5 py-0.5 text-[11px] font-bold text-black hover:bg-amber-500"
                        >
                          <Pause className="h-3 w-3" />
                          <span>Pause</span>
                        </button>
                        <button
                          type="button"
                          onClick={cancelMovieUpload}
                          className="inline-flex items-center gap-1 rounded bg-red-900/80 px-2 py-0.5 text-[11px] font-bold text-white"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : movieUploadPaused ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={resumeMovieUpload}
                          className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold text-black hover:bg-emerald-400"
                        >
                          <Play className="h-3 w-3" />
                          <span>Resume</span>
                        </button>
                        <button
                          type="button"
                          onClick={resetMovieForm}
                          className="inline-flex items-center gap-1 rounded bg-red-900/80 px-2 py-0.5 text-[11px] font-bold text-white"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : (
                      <span className="font-semibold text-[#f0cf65]">
                        R2 Bucket: {r2BucketName || 'vjemma-movies'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#b0aab8]">
                    <span className="truncate">{uploadFileNameText}</span>
                    <span className="font-extrabold text-[#d4af37] tabular-nums">{uploadPct}%</span>
                  </div>
                  <div className="my-2 h-3.5 w-full overflow-hidden rounded-lg border border-[#d4af37]/40 bg-[#1a1824]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        uploadErrorText
                          ? 'bg-red-500'
                          : movieUploadPaused
                            ? 'bg-amber-500'
                            : movieUploadReady
                              ? 'bg-gradient-to-r from-emerald-500 to-[#d4af37]'
                              : 'bg-gradient-to-r from-[#6a0dad] to-[#d4af37]'
                      }`}
                      style={{ width: `${uploadPct}%` }}
                    />
                  </div>
                  {uploadErrorText && (
                    <div className="text-xs font-bold text-red-300">{uploadErrorText}</div>
                  )}
                </div>

                {/* BUTTON 3: SAVE MOVIE */}
                <div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={uploadInProgress}
                      onClick={saveMovieRecord}
                      className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2.5 text-xs font-black uppercase tracking-wide text-black disabled:opacity-60"
                    >
                      <Save className="h-4 w-4 shrink-0" />
                      <span>
                        {uploadInProgress
                          ? `Uploading ${uploadPct}%...`
                          : editMovieId
                            ? 'SAVE MOVIE CHANGES'
                            : 'SAVE MOVIE'}
                      </span>
                    </button>
                    {editMovieId && (
                      <button
                        type="button"
                        disabled={uploadInProgress}
                        onClick={resetMovieForm}
                        className="min-h-[46px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Click ONLY after video uploaded or link pasted.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Saved Movies
            </h3>
            {state.movies.length === 0 ? (
              <p className="text-xs text-[#b0aab8]">No movies saved yet.</p>
            ) : (
              <div className="space-y-2.5">
                {state.movies.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <AdminThumb srcRef={m.poster} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{m.title}</div>
                        <div className="text-xs text-[#b0aab8]">
                          {[m.year, m.country, m.category || 'Uncategorized', m.genre, m.label]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => startEditMovie(m.id)}
                        className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      {m.poster && (
                        <button
                          type="button"
                          onClick={() => deleteMoviePosterOnly(m.id)}
                          className="min-h-[40px] rounded-md border border-white/25 bg-[#2a153a] px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Delete Poster
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteMovie(m.id)}
                        className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BANNERS */}
      {activeTab === 'banners' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
              {editBannerId ? 'Edit Banner Settings' : 'Banner Settings (Max 10 · Auto-Flips Every 5 Seconds)'}
            </h3>
            <p className="mb-3 text-xs text-[#b0aab8]">
              Banners flip smoothly every 5 seconds. Optionally type Banner Text, Sub-Text, and Button Text below.
            </p>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Banner Text</label>
                <input
                  type="text"
                  value={bannerTitle}
                  onChange={(e) => setBannerTitle(e.target.value)}
                  placeholder="Type anything about this banner..."
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Banner Sub-Text</label>
                  <input
                    type="text"
                    value={bannerSubText}
                    onChange={(e) => setBannerSubText(e.target.value)}
                    placeholder="e.g. Watch dubbed in Luo now"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Banner Button Text</label>
                  <input
                    type="text"
                    value={bannerButtonText}
                    onChange={(e) => setBannerButtonText(e.target.value)}
                    placeholder="e.g. Watch Now"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Banner Image: Direct Upload Button</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => bannerFileRef.current?.click()}
                    className="min-h-[42px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-xs font-extrabold text-white"
                  >
                    Direct Upload Banner Image
                  </button>
                  <input
                    ref={bannerFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleBannerFileChange}
                    className="hidden"
                  />
                  <span className="text-xs text-[#b0aab8]">
                    {bannerFileRef.current?.files?.[0]?.name || 'Or paste banner link below'}
                  </span>
                </div>
              </div>
              <div>
                <label className={labelCls}>Or Paste Banner Image Link</label>
                <input
                  type="url"
                  value={bannerLink}
                  onChange={(e) => {
                    setBannerLink(e.target.value);
                    setBannerPreview(e.target.value.trim());
                  }}
                  placeholder="https://..."
                  className={inputCls}
                />
              </div>
              {bannerPreview && (
                <img
                  src={bannerPreview}
                  alt="Banner Preview"
                  referrerPolicy="no-referrer"
                  className="h-24 w-44 rounded-md border border-[#d4af37] object-cover"
                />
              )}
              {bannerUploadStatus && (
                <div className="rounded-lg border border-[#6a0dad]/50 bg-[#08070d] px-3 py-2 text-xs font-semibold text-[#f0cf65]">
                  {bannerUploadStatus}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveBannerRecord}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
                >
                  {editBannerId ? 'Update Banner' : 'Save Banner'}
                </button>
                {editBannerId && (
                  <button
                    type="button"
                    onClick={resetBannerForm}
                    className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Saved Banners ({state.banners.length}/10)
            </h3>
            {state.banners.length === 0 ? (
              <p className="text-xs text-[#b0aab8]">No banners added yet (0/10).</p>
            ) : (
              <div className="space-y-2.5">
                {state.banners.map((b, idx) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <AdminThumb srcRef={b.image} className="h-12 w-24 border border-[#d4af37]" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">
                          {b.title?.trim() || `Banner #${idx + 1}`}
                        </div>
                        {(b.subText?.trim() || b.buttonText?.trim()) && (
                          <div className="truncate text-xs text-[#b0aab8]">
                            {[b.subText?.trim(), b.buttonText?.trim()].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setEditBannerId(b.id);
                          setBannerTitle(b.title || '');
                          setBannerSubText(b.subText || '');
                          setBannerButtonText(b.buttonText || '');
                          setBannerLink(b.image || '');
                          setBannerPreview(await resolveMediaUrl(b.image));
                        }}
                        className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const syncRes = await updateState((prev) => ({
                            ...prev,
                            banners: prev.banners.filter((x) => x.id !== b.id),
                          }));
                          if (syncRes && !syncRes.ok) return;
                          onNotify('Saved Live! Banner deleted.');
                        }}
                        className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SERIES (SEPARATE SEASON BOX & EPISODE BOX) */}
      {activeTab === 'series' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">Season Box</h3>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Series Title</label>
                <input
                  type="text"
                  value={seasonSeriesTitle}
                  onChange={(e) => setSeasonSeriesTitle(e.target.value)}
                  placeholder="Series Title"
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Season Number</label>
                  <input
                    type="number"
                    value={seasonNumber}
                    onChange={(e) => setSeasonNumber(e.target.value)}
                    placeholder="1"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Year</label>
                  <input
                    type="number"
                    value={seasonYear}
                    onChange={(e) => setSeasonYear(e.target.value)}
                    placeholder="2026"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Duration / Time</label>
                  <input
                    type="text"
                    value={seasonDuration}
                    onChange={(e) => setSeasonDuration(e.target.value)}
                    placeholder="e.g. 45m per ep"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Actors Names</label>
                <input
                  type="text"
                  value={seasonActors}
                  onChange={(e) => setSeasonActors(e.target.value)}
                  placeholder="e.g. Okello Moses, Akello Grace"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Description</label>
                <textarea
                  value={seasonDescription}
                  onChange={(e) => setSeasonDescription(e.target.value)}
                  placeholder="Series description..."
                  className={`${inputCls} min-h-[70px] resize-y`}
                />
              </div>
              <div>
                <label className={labelCls}>
                  Genres ({availableSeasonGenreChoices.length} Options · Searchable Multi-Select)
                </label>
                <SearchableMultiSelect
                  idPrefix="sea-gen"
                  placeholder="Search 50 genres..."
                  options={availableSeasonGenreChoices}
                  selected={selectedSeasonGenres}
                  onToggle={toggleSeasonGenre}
                />
              </div>
              <div>
                <label className={labelCls}>
                  Categories ({availableSeasonCategoryChoices.length} Options · Searchable Multi-Select)
                </label>
                <SearchableMultiSelect
                  idPrefix="sea-cat"
                  placeholder="Search categories..."
                  options={availableSeasonCategoryChoices}
                  groups={CATEGORY_GROUPS}
                  selected={selectedSeasonCategories}
                  onToggle={toggleSeasonCategory}
                />
              </div>
              <BadgeCheckboxGroup selected={seasonBadges} onToggle={toggleSeasonBadge} />
              <SectionPlacementGroup selected={seasonSections} onToggle={toggleSeasonSection} />
              <div>
                <label className={labelCls}>Custom Poster Label (Optional) — e.g. VIP</label>
                <input
                  type="text"
                  value={seasonLabel}
                  onChange={(e) => setSeasonLabel(e.target.value)}
                  placeholder="Optional legacy label (use Badges checkboxes above)"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Series Poster (Direct Upload Button + Image Link)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => seasonPosterFileRef.current?.click()}
                    className="min-h-[42px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-2 text-xs font-extrabold text-white"
                  >
                    Direct Upload Season Poster
                  </button>
                  <input
                    ref={seasonPosterFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleSeasonPosterFileChange}
                    className="hidden"
                  />
                  <span className="text-xs text-[#b0aab8]">
                    {seasonPosterFileRef.current?.files?.[0]?.name || 'Or paste image link below'}
                  </span>
                </div>
                <input
                  type="url"
                  value={seasonPosterLink}
                  onChange={(e) => {
                    setSeasonPosterLink(e.target.value);
                    setSeasonPosterRemoved(false);
                    setSeasonPosterPreview(e.target.value.trim());
                  }}
                  placeholder="Paste Season Poster image link (https://...)"
                  className={`${inputCls} mt-2`}
                />
                {seasonPosterPreview && (
                  <div className="mt-2 flex items-end gap-3">
                    <img
                      src={seasonPosterPreview}
                      alt="Season Poster Preview"
                      referrerPolicy="no-referrer"
                      className="h-[110px] w-[80px] rounded-md border border-[#d4af37] object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSeasonPosterRemoved(true);
                        setSeasonPosterPreview('');
                        setSeasonPosterLink('');
                        if (seasonPosterFileRef.current) seasonPosterFileRef.current.value = '';
                        onNotify('Season poster removed. Tap Save Season to apply.');
                      }}
                      className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Delete Poster
                    </button>
                  </div>
                )}
              </div>
              {(seasonUploadInProgress || seasonUploadPct > 0 || seasonUploadError || seasonPosterFileRef.current?.files?.[0]) && (
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    seasonUploadInProgress
                      ? 'border-[#d4af37] bg-[#140d22]'
                      : seasonUploadError
                        ? 'border-red-500/70 bg-red-950/30'
                        : seasonUploadPct === 100
                          ? 'border-emerald-500/60 bg-emerald-950/20'
                          : 'border-[#6a0dad]/45 bg-[#08070d]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#b0aab8]">
                    <span className="font-bold text-white">
                      {seasonUploadInProgress
                        ? 'Uploading Season Poster to R2...'
                        : seasonUploadError
                          ? 'Season R2 Upload Failed'
                          : 'R2 Season Poster Upload'}
                    </span>
                    <span className="font-semibold text-[#f0cf65]">
                      {seasonUploadTransferText || 'R2 Bucket: vjemma-movies'}
                    </span>
                  </div>
                  <div className="my-2 h-3 w-full overflow-hidden rounded-lg border border-[#d4af37]/40 bg-[#1a1824]">
                    <div
                      className="h-full bg-gradient-to-r from-[#6a0dad] to-[#d4af37] transition-all duration-300"
                      style={{ width: `${seasonUploadPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-[#d4af37] tabular-nums">{seasonUploadPct}%</span>
                    <span className={seasonUploadError ? 'font-bold text-red-300' : 'font-bold text-white'}>
                      {seasonUploadStatus}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={resetSeasonForm}
                  className="min-h-[44px] rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2 text-xs font-bold text-white"
                >
                  + Add Season
                </button>
                <button
                  type="button"
                  disabled={seasonUploadInProgress}
                  onClick={saveSeasonRecord}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black disabled:opacity-60"
                >
                  {seasonUploadInProgress ? `Uploading ${seasonUploadPct}%...` : 'Save Season'}
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {state.seasons.length === 0 ? (
                <p className="text-xs text-[#b0aab8]">No seasons added yet.</p>
              ) : (
                state.seasons.map((s) => {
                  const epCount = state.episodes.filter((ep) => ep.seasonId === s.id).length;
                  const isActiveSeason = episodeSeasonId === s.id;
                  return (
                  <div
                    key={s.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 transition-colors ${
                      isActiveSeason
                        ? 'border-[#d4af37] bg-[#1a112a]'
                        : 'border-[#d4af37]/25 bg-[#0a090f]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <AdminThumb srcRef={s.poster} className="h-14 w-10" />
                      <div>
                        <div className="text-sm font-bold text-white">{s.seriesTitle}</div>
                        <div className="text-xs text-[#d4af37]">
                          Season {s.seasonNumber} · {epCount} {epCount === 1 ? 'Episode' : 'Episodes'}
                          {s.label ? ` · ${s.label}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!episodeUploadInProgress) {
                            setEditEpisodeId('');
                            setEpisodeTitle('');
                            setEpisodeNumber(getNextEpisodeNumber(s.id));
                          }
                          setEpisodeSeasonId(s.id);
                          episodeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className={`min-h-[40px] rounded-md border px-3 py-1.5 text-xs font-extrabold ${
                          isActiveSeason
                            ? 'border-[#facc15] bg-[#facc15] text-black'
                            : 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70'
                        }`}
                      >
                        Episodes ({epCount})
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setEditSeasonId(s.id);
                          setSeasonSeriesTitle(s.seriesTitle);
                          setSeasonNumber(s.seasonNumber);
                          setSeasonLabel(s.label || '');
                          setSeasonBadges(getEffectivePosterBadges(s));
                          setSeasonSections(parseMovieGenres(s.sections));
                          setSeasonGenre(parseMovieGenres(s.genres, s.genre).join(', '));
                          setSeasonCategory(parseMovieGenres(s.categories, s.category).join(', '));
                          setSeasonYear(s.year || '');
                          setSeasonDuration(s.duration || '');
                          setSeasonActors(s.actors || '');
                          setSeasonDescription(s.description || '');
                          setSeasonPosterRemoved(false);
                          setSeasonPosterLink(s.poster || '');
                          setSeasonPosterPreview(await resolveMediaUrl(s.poster));
                        }}
                        className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      {s.poster && (
                        <button
                          type="button"
                          onClick={async () => {
                            const syncRes = await updateState((prev) => ({
                              ...prev,
                              seasons: prev.seasons.map((x) =>
                                x.id === s.id ? { ...x, poster: '' } : x
                              ),
                            }));
                            if (syncRes && !syncRes.ok) return;
                            if (editSeasonId === s.id) {
                              setSeasonPosterRemoved(true);
                              setSeasonPosterPreview('');
                              setSeasonPosterLink('');
                            }
                            onNotify('Saved Live! Season poster deleted.');
                          }}
                          className="min-h-[40px] rounded-md border border-white/25 bg-[#2a153a] px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Delete Poster
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          const syncRes = await updateState((prev) => ({
                            ...prev,
                            seasons: prev.seasons.filter((x) => x.id !== s.id),
                            episodes: prev.episodes.filter((ep) => ep.seasonId !== s.id),
                          }));
                          if (syncRes && !syncRes.ok) return;
                          onNotify('Saved Live! Season deleted.');
                        }}
                        className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>

          <div
            ref={episodeBoxRef}
            className="scroll-mt-20 rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                Episode Box
              </h3>
              {episodeSeasonId && (() => {
                const activeSea = state.seasons.find((s) => s.id === episodeSeasonId);
                if (!activeSea) return null;
                return (
                  <button
                    type="button"
                    onClick={() => setEpisodeSeasonId('')}
                    className="rounded-md border border-white/20 bg-[#1b152a] px-2.5 py-1 text-[11px] font-bold text-white/85 hover:border-[#d4af37] hover:text-[#f0cf65]"
                  >
                    Show All Series
                  </button>
                );
              })()}
            </div>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Select Season First</label>
                <select
                  value={episodeSeasonId}
                  onChange={(e) => {
                    const nextSeasonId = e.target.value;
                    setEpisodeSeasonId(nextSeasonId);
                    if (nextSeasonId && !editEpisodeId && !episodeUploadInProgress) {
                      setEpisodeNumber(getNextEpisodeNumber(nextSeasonId));
                    }
                  }}
                  className={inputCls}
                >
                  <option value="">-- Select Season (Showing All Grouped) --</option>
                  {state.seasons.map((s) => {
                    const count = state.episodes.filter((ep) => ep.seasonId === s.id).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.seriesTitle} - Season {s.seasonNumber} ({count}{' '}
                        {count === 1 ? 'ep' : 'eps'})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>Episode #</label>
                  <input
                    type="number"
                    value={episodeNumber}
                    onChange={(e) => setEpisodeNumber(e.target.value)}
                    placeholder="1"
                    className={inputCls}
                  />
                </div>
                <div className="col-span-2">
                  <label className={labelCls}>Episode Title</label>
                  <input
                    type="text"
                    value={episodeTitle}
                    onChange={(e) => setEpisodeTitle(e.target.value)}
                    placeholder="Episode Title"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="space-y-3 rounded-xl border border-[#d4af37]/35 bg-[#0a0812] p-3.5">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#f0cf65]">
                  Episode Video (3 Clear Steps · Direct Browser → R2)
                </div>

                {/* BUTTON 1: UPLOAD VIDEO FILE FROM PHONE / COMPUTER */}
                <div>
                  <button
                    type="button"
                    disabled={episodeUploadInProgress}
                    onClick={() => {
                      if (selectedEpisodeFile && episodeUploadError) {
                        void startEpisodeVideoFileUpload(selectedEpisodeFile);
                      } else {
                        episodeVideoFileRef.current?.click();
                      }
                    }}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border-2 border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white shadow disabled:opacity-60"
                  >
                    <Upload className="h-4 w-4 shrink-0" />
                    <span>
                      {selectedEpisodeFile && episodeUploadError
                        ? 'RETRY UPLOAD VIDEO FILE FROM PHONE / COMPUTER'
                        : 'UPLOAD VIDEO FILE FROM PHONE / COMPUTER'}
                    </span>
                  </button>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Use if video is on your phone. Goes direct to R2.
                  </p>
                  <input
                    ref={episodeVideoFileRef}
                    type="file"
                    accept="video/*,audio/*,.mp4,.mkv,.avi,.mov,.webm,.mp3,.m4v,.flv,.wmv,.3gp,.ts,.ogg,.ogv,.mpeg,.mpg"
                    onChange={(e) => handleEpisodeVideoFileChange(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </div>

                {/* BUTTON 2: PASTE VIDEO LINK HERE */}
                <div>
                  <button
                    type="button"
                    disabled={episodeUploadInProgress}
                    onClick={handlePasteEpisodeLink}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-[#d4af37]/70 bg-[#181028] px-4 py-2 text-xs font-extrabold uppercase tracking-wide text-[#f0cf65] hover:bg-[#23163b] disabled:opacity-60"
                  >
                    <Link2 className="h-4 w-4 shrink-0" />
                    <span>PASTE VIDEO LINK HERE</span>
                  </button>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Use if you already uploaded to R2. Paste pub-...r2.dev link.
                  </p>
                  <input
                    ref={episodeVideoLinkRef}
                    type="url"
                    value={episodeVideoLink}
                    onChange={(e) => {
                      setEpisodeVideoLink(e.target.value);
                      setUploadedEpisodeVideoRef('');
                    }}
                    placeholder="https://pub-...r2.dev/..."
                    className={`${inputCls} mt-1.5`}
                  />
                </div>

                {/* OPTIONAL EPISODE DATA SAVER / 360P VIDEO */}
                <div className="rounded-lg border border-emerald-500/35 bg-[#091214] p-2.5">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-300">
                      Episode Data Saver / 360p Video (Optional)
                    </span>
                    <button
                      type="button"
                      disabled={episodeDataSaverUploading || episodeUploadInProgress}
                      onClick={() => episodeDataSaverFileRef.current?.click()}
                      className="rounded-md border border-emerald-400/70 bg-emerald-700/80 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-600 disabled:opacity-60"
                    >
                      {episodeDataSaverUploading
                        ? `Uploading ${episodeDataSaverPct}%...`
                        : 'Upload 360p / Low-Data File'}
                    </button>
                    <input
                      ref={episodeDataSaverFileRef}
                      type="file"
                      accept="video/*,audio/*,.mp4,.mkv,.avi,.mov,.webm,.mp3,.m4v,.flv,.wmv,.3gp,.ts,.ogg,.ogv,.mpeg,.mpg"
                      onChange={(e) => void handleEpisodeDataSaverFileUpload(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </div>
                  <input
                    type="url"
                    value={episodeDataSaverLink}
                    onChange={(e) => setEpisodeDataSaverLink(e.target.value)}
                    placeholder="Optional low-MB 360p R2 URL for slow connections..."
                    className={inputCls}
                  />
                  {episodeDataSaverStatus && (
                    <div className="mt-1 text-[11px] font-semibold text-emerald-300">
                      {episodeDataSaverStatus}
                    </div>
                  )}
                </div>

                {/* EPISODE R2 UPLOAD PROGRESS BAR */}
                <div
                  className={`rounded-xl border p-3 transition-colors ${
                    episodeUploadInProgress
                      ? 'border-[#d4af37] bg-[#140d22] shadow-md shadow-[#6a0dad]/30'
                      : episodeUploadPaused
                        ? 'border-amber-500/70 bg-amber-950/20'
                        : episodeUploadError
                          ? 'border-red-500/70 bg-red-950/30'
                          : episodeUploadReady
                            ? 'border-emerald-500/60 bg-emerald-950/20'
                            : 'border-[#6a0dad]/45 bg-[#08070d]'
                  }`}
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-white">
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                          episodeUploadInProgress
                            ? 'bg-[#d4af37] animate-pulse'
                            : episodeUploadPaused
                              ? 'bg-amber-400'
                              : episodeUploadError
                                ? 'bg-red-500'
                                : episodeUploadReady
                                  ? 'bg-emerald-400'
                                  : 'bg-white/30'
                        }`}
                      />
                      <span>
                        {episodeUploadInProgress
                          ? episodeUploadTransferText || formatUploadProgressBanner(episodeUploadPct)
                          : episodeUploadPaused
                            ? episodeUploadTransferText || `Paused at ${episodeUploadPct}%`
                            : episodeUploadError
                              ? 'R2 UPLOAD FAILED'
                              : episodeUploadReady
                                ? 'EPISODE READY IN R2 — CLICK SAVE EPISODE'
                                : 'SERIES EPISODE SMART 5MB ADAPTIVE R2 UPLOADER'}
                      </span>
                    </div>
                    {episodeUploadInProgress ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={pauseEpisodeUpload}
                          className="inline-flex items-center gap-1 rounded bg-amber-600/90 px-2.5 py-0.5 text-[11px] font-bold text-black hover:bg-amber-500"
                        >
                          <Pause className="h-3 w-3" />
                          <span>Pause</span>
                        </button>
                        <button
                          type="button"
                          onClick={cancelEpisodeUpload}
                          className="inline-flex items-center gap-1 rounded bg-red-900/80 px-2 py-0.5 text-[11px] font-bold text-white"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : episodeUploadPaused ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={resumeEpisodeUpload}
                          className="inline-flex items-center gap-1 rounded bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold text-black hover:bg-emerald-400"
                        >
                          <Play className="h-3 w-3" />
                          <span>Resume</span>
                        </button>
                        <button
                          type="button"
                          onClick={resetEpisodeForm}
                          className="inline-flex items-center gap-1 rounded bg-red-900/80 px-2 py-0.5 text-[11px] font-bold text-white"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    ) : (
                      <span className="font-semibold text-[#f0cf65]">
                        R2 Bucket: {r2BucketName || 'vjemma-movies'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#b0aab8]">
                    <span className="truncate">
                      {selectedEpisodeFile?.name || episodeFileName || 'No episode file selected'}
                    </span>
                    <span className="font-extrabold text-[#d4af37] tabular-nums">{episodeUploadPct}%</span>
                  </div>
                  <div className="my-2 h-3.5 w-full overflow-hidden rounded-lg border border-[#d4af37]/40 bg-[#1a1824]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        episodeUploadError
                          ? 'bg-red-500'
                          : episodeUploadPaused
                            ? 'bg-amber-500'
                            : episodeUploadReady
                              ? 'bg-gradient-to-r from-emerald-500 to-[#d4af37]'
                              : 'bg-gradient-to-r from-[#6a0dad] to-[#d4af37]'
                      }`}
                      style={{ width: `${episodeUploadPct}%` }}
                    />
                  </div>
                  {episodeUploadError && (
                    <div className="text-xs font-bold text-red-300">{episodeUploadError}</div>
                  )}
                </div>

                {/* BUTTON 3: SAVE EPISODE */}
                <div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={episodeUploadInProgress}
                      onClick={saveEpisodeRecord}
                      className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2.5 text-xs font-black uppercase tracking-wide text-black disabled:opacity-60"
                    >
                      <Save className="h-4 w-4 shrink-0" />
                      <span>
                        {episodeUploadInProgress
                          ? `Uploading ${episodeUploadPct}%...`
                          : 'SAVE EPISODE'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={episodeUploadInProgress}
                      onClick={resetEpisodeForm}
                      className="min-h-[46px] rounded-lg border border-white/25 bg-[#1b152a] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                    >
                      {editEpisodeId ? 'Cancel Edit' : '+ Clear / New'}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-[#c7bfdc]">
                    Click ONLY after video uploaded or link pasted.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              {(() => {
                const renderEpisodeRow = (ep: Episode, seaLabel: string) => (
                  <div
                    key={ep.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 ${
                      editEpisodeId === ep.id
                        ? 'border-[#facc15] bg-[#1a1326]'
                        : 'border-[#d4af37]/25 bg-[#0a090f]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-white">
                        Ep {ep.episodeNumber}: {ep.title}
                      </div>
                      <div className="text-xs text-[#b0aab8]">{seaLabel}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditEpisodeId(ep.id);
                          setEpisodeSeasonId(ep.seasonId);
                          setEpisodeNumber(ep.episodeNumber);
                          setEpisodeTitle(ep.title);
                          setEpisodeVideoLink(ep.video || '');
                          setUploadedEpisodeVideoRef(ep.video || '');
                          setEpisodeDataSaverLink(ep.dataSaverVideo || '');
                          setEpisodeDataSaverStatus(ep.dataSaverVideo ? 'Data Saver 360p episode attached' : '');
                          setSelectedEpisodeFile(null);
                          setEpisodeUploadPct(ep.video ? 100 : 0);
                          setEpisodeUploadReady(Boolean(ep.video));
                          setEpisodeUploadError('');
                          setEpisodeUploadTransferText('');
                          setEpisodeUploadStatus(ep.video ? 'Existing episode video ready' : 'Ready');
                          setEpisodeFileName('');
                          episodeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const syncRes = await updateState((prev) => ({
                            ...prev,
                            episodes: prev.episodes.filter((x) => x.id !== ep.id),
                          }));
                          if (syncRes && !syncRes.ok) return;
                          onNotify('Saved Live! Episode deleted.');
                        }}
                        className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );

                // STRICT SINGLE-SEASON VIEW: Show ONLY episodes for the selected series/season
                if (episodeSeasonId) {
                  const selectedSea = state.seasons.find((s) => s.id === episodeSeasonId);
                  const seaLabel = selectedSea
                    ? `${selectedSea.seriesTitle} (S${selectedSea.seasonNumber})`
                    : 'Selected Season';
                  const seasonEps = getSortedEpisodesForSeason(episodeSeasonId);
                  return (
                    <div className="rounded-xl border border-[#d4af37]/50 bg-[#0d0a16] p-3">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                        <div className="flex items-center gap-2.5">
                          {selectedSea && (
                            <AdminThumb srcRef={selectedSea.poster} className="h-11 w-8 shrink-0" />
                          )}
                          <div>
                            <div className="text-sm font-extrabold text-[#facc15]">
                              {selectedSea ? selectedSea.seriesTitle : 'Selected Season'}
                            </div>
                            <div className="text-xs text-[#c7bfdc]">
                              {selectedSea ? `Season ${selectedSea.seasonNumber} · ` : ''}
                              {seasonEps.length} {seasonEps.length === 1 ? 'Episode' : 'Episodes'} (only this series)
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEpisodeSeasonId('')}
                          className="min-h-[34px] rounded-md border border-white/20 bg-[#1b152a] px-3 py-1 text-[11px] font-bold text-white/85 hover:border-[#d4af37] hover:text-[#f0cf65]"
                        >
                          View All Series Groups
                        </button>
                      </div>
                      {seasonEps.length === 0 ? (
                        <p className="py-2 text-xs text-[#b0aab8]">
                          No episodes added for {seaLabel} yet. Add Episode 1 above.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {seasonEps.map((ep) => renderEpisodeRow(ep, seaLabel))}
                        </div>
                      )}
                    </div>
                  );
                }

                // GROUPED OVERVIEW: When no season is selected, group episodes cleanly by series/season
                if (state.episodes.length === 0) {
                  return <p className="text-xs text-[#b0aab8]">No episodes added yet.</p>;
                }

                const knownSeasonIds = new Set(state.seasons.map((s) => s.id));
                const orphanedEps = state.episodes
                  .filter((ep) => !knownSeasonIds.has(ep.seasonId))
                  .sort((a, b) => Number(a.episodeNumber || 0) - Number(b.episodeNumber || 0));

                return (
                  <div className="space-y-3">
                    {state.seasons.map((sea) => {
                      const seasonEps = getSortedEpisodesForSeason(sea.id);
                      if (seasonEps.length === 0) return null;
                      const seaLabel = `${sea.seriesTitle} (S${sea.seasonNumber})`;
                      return (
                        <div
                          key={`ep-grp-${sea.id}`}
                          className="rounded-xl border border-[#d4af37]/30 bg-[#0d0a16] p-3"
                        >
                          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                            <div className="flex items-center gap-2.5">
                              <AdminThumb srcRef={sea.poster} className="h-10 w-7 shrink-0" />
                              <div>
                                <div className="text-sm font-extrabold text-white">
                                  {sea.seriesTitle}
                                </div>
                                <div className="text-xs text-[#d4af37]">
                                  Season {sea.seasonNumber} · {seasonEps.length}{' '}
                                  {seasonEps.length === 1 ? 'Episode' : 'Episodes'}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                if (!episodeUploadInProgress) {
                                  setEditEpisodeId('');
                                  setEpisodeTitle('');
                                  setEpisodeNumber(getNextEpisodeNumber(sea.id));
                                }
                                setEpisodeSeasonId(sea.id);
                                episodeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }}
                              className="min-h-[34px] rounded-md border border-[#d4af37]/70 bg-[#6a0dad]/80 px-3 py-1 text-[11px] font-extrabold text-[#f0cf65] hover:bg-[#6a0dad]"
                            >
                              + Add Episode
                            </button>
                          </div>
                          <div className="space-y-2">
                            {seasonEps.map((ep) => renderEpisodeRow(ep, seaLabel))}
                          </div>
                        </div>
                      );
                    })}

                    {orphanedEps.length > 0 && (
                      <div className="rounded-xl border border-rose-500/35 bg-[#120a10] p-3">
                        <div className="mb-2 text-xs font-extrabold text-rose-300">
                          Unassigned / Unknown Season ({orphanedEps.length})
                        </div>
                        <div className="space-y-2">
                          {orphanedEps.map((ep) => renderEpisodeRow(ep, 'Unknown Season'))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3B: LIVE TV CHANNELS */}
      {activeTab === 'livetv' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              {editTvId ? `Edit Live TV Link: ${tvName}` : 'Add / Edit Live TV Links'}
            </h3>
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>TV Channel Name</label>
                  <input
                    type="text"
                    value={tvName}
                    onChange={(e) => setTvName(e.target.value)}
                    placeholder="e.g. VJ EMMA TV, NBS, Bukedde TV"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Category / Tag (Optional)</label>
                  <input
                    type="text"
                    value={tvCategory}
                    onChange={(e) => setTvCategory(e.target.value)}
                    placeholder="e.g. Gospel, News, Luo TV, Sports"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Live TV Stream Link (URL / M3U8 / YouTube Live / Embed)</label>
                <input
                  type="url"
                  value={tvStreamUrl}
                  onChange={(e) => setTvStreamUrl(e.target.value)}
                  placeholder="https://..."
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Channel Poster / Logo (Optional Upload or Link)</label>
                <input
                  ref={tvPosterFileRef}
                  type="file"
                  accept="image/*"
                  onChange={handleTvPosterFileChange}
                  className={inputCls}
                />
                <input
                  type="url"
                  value={tvPosterLink}
                  onChange={(e) => {
                    setTvPosterLink(e.target.value);
                    setTvPosterRemoved(false);
                    setTvPosterPreview(e.target.value.trim());
                  }}
                  placeholder="Or paste Channel Logo/Poster link (https://...)"
                  className={`${inputCls} mt-2`}
                />
                {tvPosterPreview && (
                  <div className="mt-2 flex items-end gap-3">
                    <img
                      src={tvPosterPreview}
                      alt="TV Channel Preview"
                      referrerPolicy="no-referrer"
                      className="h-16 w-24 rounded-md border border-[#d4af37] object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setTvPosterRemoved(true);
                        setTvPosterPreview('');
                        setTvPosterLink('');
                        if (tvPosterFileRef.current) tvPosterFileRef.current.value = '';
                        onNotify('Channel poster removed. Tap Save TV Link to apply.');
                      }}
                      className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Delete Poster
                    </button>
                  </div>
                )}
                {tvUploadStatus && (
                  <div className="mt-2 rounded-lg border border-[#6a0dad]/50 bg-[#08070d] px-3 py-2 text-xs font-semibold text-[#f0cf65]">
                    {tvUploadStatus}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveTvChannelRecord}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
                >
                  Save TV Link
                </button>
                {editTvId && (
                  <button
                    type="button"
                    onClick={resetTvForm}
                    className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              Saved Live TV Links ({state.liveTvChannels?.length || 0})
            </h3>
            {!state.liveTvChannels || state.liveTvChannels.length === 0 ? (
              <p className="text-xs text-[#b0aab8]">No Live TV links added yet.</p>
            ) : (
              <div className="space-y-2.5">
                {state.liveTvChannels.map((ch) => (
                  <div
                    key={ch.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <AdminThumb srcRef={ch.poster} className="h-12 w-16" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{ch.name}</div>
                        <div className="truncate text-xs text-[#b0aab8]">{ch.streamUrl}</div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => startEditTvChannel(ch.id)}
                        className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteTvChannel(ch.id)}
                        className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: GENRES & CATEGORIES (WITH EDIT BUTTONS FOR EVERY GENRE & CATEGORY) */}
      {activeTab === 'categories' && (
        <div className="space-y-4">
          {/* GENRES WITH EDIT BUTTONS */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                  Genres ({oneLineGenres.length})
                </h3>
                <p className="text-xs text-[#b0aab8]">
                  Tap Edit next to any genre to rename it, or add a new genre. Changes update live for all users without deleting movies.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={tabNewGenreInput}
                onChange={(e) => setTabNewGenreInput(e.target.value)}
                placeholder="Type new genre..."
                className={`${inputCls} flex-1 min-w-[180px]`}
              />
              <button
                type="button"
                onClick={async () => {
                  const ok = await handleAddAndSaveNewGenre(tabNewGenreInput, false);
                  if (ok) setTabNewGenreInput('');
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-black text-black"
              >
                <Plus className="h-4 w-4" />
                <span>Add New Genre</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {oneLineGenres.map((genreName) => {
                const isEditingThis = editingGenreName === genreName;
                return (
                  <div
                    key={`tab-gen-${genreName}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#6a0dad]/45 bg-[#09080f] p-2.5"
                  >
                    {isEditingThis ? (
                      <div className="flex w-full items-center gap-1.5">
                        <input
                          type="text"
                          value={editingGenreDraft}
                          onChange={(e) => setEditingGenreDraft(e.target.value)}
                          className="min-h-[36px] flex-1 rounded border border-[#d4af37] bg-[#140e22] px-2.5 py-1 text-xs font-bold text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEditedGenre(genreName, editingGenreDraft)}
                          className="min-h-[36px] rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-black text-black"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGenreName(null);
                            setEditingGenreDraft('');
                          }}
                          className="min-h-[36px] rounded border border-white/20 px-2 py-1 text-[11px] font-bold text-white/80"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="truncate text-xs font-bold text-white">{genreName}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGenreName(genreName);
                            setEditingGenreDraft(genreName);
                          }}
                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded border border-[#d4af37]/70 bg-[#1c102e] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#6a0dad]"
                        >
                          <Edit2 className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* CATEGORIES WITH EDIT BUTTONS */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4 space-y-3">
            <div>
              <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                Categories ({oneLineCategories.length})
              </h3>
              <p className="text-xs text-[#b0aab8]">
                Tap Edit next to any category to rename it, or add a new category. Changes update live for all users without deleting movies.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={tabNewCategoryInput}
                onChange={(e) => setTabNewCategoryInput(e.target.value)}
                placeholder="Type new category..."
                className={`${inputCls} flex-1 min-w-[180px]`}
              />
              <button
                type="button"
                onClick={async () => {
                  const ok = await handleAddAndSaveNewCategory(tabNewCategoryInput, false);
                  if (ok) setTabNewCategoryInput('');
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#d4af37] px-4 py-2 text-xs font-black text-black"
              >
                <Plus className="h-4 w-4" />
                <span>Add New Category</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {oneLineCategories.map((catName) => {
                const isEditingThis = editingCategoryName === catName;
                return (
                  <div
                    key={`tab-cat-${catName}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#6a0dad]/45 bg-[#09080f] p-2.5"
                  >
                    {isEditingThis ? (
                      <div className="flex w-full items-center gap-1.5">
                        <input
                          type="text"
                          value={editingCategoryDraft}
                          onChange={(e) => setEditingCategoryDraft(e.target.value)}
                          className="min-h-[36px] flex-1 rounded border border-[#d4af37] bg-[#140e22] px-2.5 py-1 text-xs font-bold text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEditedCategory(catName, editingCategoryDraft)}
                          className="min-h-[36px] rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-black text-black"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCategoryName(null);
                            setEditingCategoryDraft('');
                          }}
                          className="min-h-[36px] rounded border border-white/20 px-2 py-1 text-[11px] font-bold text-white/80"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="truncate text-xs font-bold text-white">{catName}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCategoryName(catName);
                            setEditingCategoryDraft(catName);
                          }}
                          className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded border border-[#d4af37]/70 bg-[#1c102e] px-2.5 py-1 text-[11px] font-bold text-[#f0cf65] hover:bg-[#6a0dad]"
                        >
                          <Edit2 className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* BULK COMMA-SEPARATED LIST EDITOR */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4 space-y-4">
            <div>
              <h3 className="mb-1 font-display text-sm font-extrabold text-[#d4af37]">
                Bulk Edit Genres &amp; Categories (Comma-Separated)
              </h3>
            </div>
            <div>
              <label className={labelCls}>Genres List (Comma-Separated)</label>
              <textarea
                value={setGenreLine}
                onChange={(e) => setSetGenreLine(e.target.value)}
                placeholder={DEFAULT_GENRE_LINE}
                className={`${inputCls} min-h-[76px] resize-y`}
              />
            </div>
            <div>
              <label className={labelCls}>Categories List (Comma-Separated)</label>
              <textarea
                value={setCategoryLine}
                onChange={(e) => setSetCategoryLine(e.target.value)}
                placeholder={DEFAULT_CATEGORY_LINE}
                className={`${inputCls} min-h-[64px] resize-y`}
              />
            </div>
            <button
              type="button"
              onClick={saveGenreLine}
              className="min-h-[42px] shrink-0 rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2 text-xs font-extrabold text-black"
            >
              Save Genres &amp; Categories
            </button>
          </div>
        </div>
      )}

      {/* TAB 4B: MOVIE REQUEST WALL MODERATION */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-extrabold text-[#d4af37]">
                  Customer Movie Requests ({(state.requests || []).length})
                </h3>
                <p className="text-xs text-[#b0aab8]">
                  Mark requests as Pending, Working On It, or Added ✅. Marking Added ✅ automatically sends a Bell notification to the requester!
                </p>
              </div>
              <button
                type="button"
                disabled={loadingRequests}
                onClick={refreshAdminRequests}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d4af37]/60 bg-[#1b102d] px-3 py-1.5 text-xs font-bold text-[#f0cf65] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {!state.requests || state.requests.length === 0 ? (
              <div className="rounded-lg border border-white/10 bg-[#09080f] p-6 text-center text-xs text-white/60">
                No movie requests submitted yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {[...state.requests]
                  .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
                  .map((req) => {
                    const isBusy = busyRequestId === req.id;
                    return (
                      <div
                        key={req.id}
                        className="rounded-xl border border-[#6a0dad]/45 bg-[#09080f] p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-black text-white">{req.title}</span>
                              <span
                                className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                  req.status === 'added'
                                    ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                                    : req.status === 'working'
                                      ? 'bg-amber-950 text-amber-300 border border-amber-500/40'
                                      : 'bg-white/10 text-white/75 border border-white/15'
                                }`}
                              >
                                {req.status === 'added'
                                  ? 'Added ✅'
                                  : req.status === 'working'
                                    ? 'Working On It'
                                    : 'Pending'}
                              </span>
                            </div>
                            <div className="mt-1 text-xs text-[#f0cf65]">
                              By {req.requesterName || 'Customer'} ·{' '}
                              {req.createdAt ? new Date(req.createdAt).toLocaleString() : 'Recently'}
                            </div>
                            {req.message && (
                              <p className="mt-1.5 text-xs text-[#d6d0e0]">{req.message}</p>
                            )}
                          </div>
                          <div className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-950/30 px-2 py-1 text-xs font-bold text-rose-300">
                            <Heart className="h-3.5 w-3.5 fill-rose-400 text-rose-400" />
                            <span className="tabular-nums">{req.likesCount || 0}</span>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy || req.status === 'pending'}
                            onClick={() => handleUpdateRequestStatus(req.id, 'pending')}
                            className="min-h-[36px] rounded-md border border-white/20 bg-[#181524] px-3 py-1 text-xs font-bold text-white/85 disabled:opacity-45"
                          >
                            Pending
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || req.status === 'working'}
                            onClick={() => handleUpdateRequestStatus(req.id, 'working')}
                            className="min-h-[36px] rounded-md border border-amber-400/50 bg-amber-950/60 px-3 py-1 text-xs font-bold text-amber-200 disabled:opacity-45"
                          >
                            Working On It
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || req.status === 'added'}
                            onClick={() => handleUpdateRequestStatus(req.id, 'added')}
                            className="min-h-[36px] rounded-md border border-emerald-400/60 bg-emerald-700 px-3 py-1 text-xs font-extrabold text-white disabled:opacity-45"
                          >
                            Added ✅
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteMovieRequest(req.id)}
                            className="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-md bg-[#b71c1c] px-3 py-1 text-xs font-bold text-white disabled:opacity-45"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4C: COMMENTS MODERATION */}
      {activeTab === 'comments' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-4">
            <h3 className="mb-1 flex items-center gap-2 font-display text-base font-extrabold text-[#d4af37]">
              <MessageSquare className="h-4 w-4" />
              <span>Customer Comments Moderation ({totalCommentsCount})</span>
            </h3>
            <p className="mb-3 text-xs text-[#b0aab8]">
              Review comments posted on Movies, Series, and Live TV. Deleting a comment removes it permanently from Cloudflare R2.
            </p>

            {totalCommentsCount === 0 ? (
              <div className="rounded-lg border border-white/10 bg-[#09080f] p-6 text-center text-xs text-white/60">
                No customer comments posted yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {Object.entries(state.comments || {})
                  .flatMap(([itemId, list]) => {
                    const mov = state.movies.find((m) => m.id === itemId);
                    const sea = state.seasons.find((s) => s.id === itemId);
                    const ch = (state.liveTvChannels || []).find((c) => c.id === itemId);
                    const itemTitle =
                      mov?.title ||
                      (sea ? `${sea.seriesTitle} S${sea.seasonNumber}` : ch?.name || itemId);
                    return (Array.isArray(list) ? list : []).map((c, idx) => ({
                      itemId,
                      itemTitle,
                      comment: c,
                      idx,
                    }));
                  })
                  .sort((a, b) => Number(b.comment.time || 0) - Number(a.comment.time || 0))
                  .map(({ itemId, itemTitle, comment, idx }) => {
                    const busyKey = `${itemId}_${comment.id || idx}`;
                    const isBusy = busyCommentKey === busyKey;
                    return (
                      <div
                        key={`${busyKey}_${idx}`}
                        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#6a0dad]/40 bg-[#09080f] p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-extrabold text-[#f0cf65]">
                              {comment.author || 'Customer'}
                            </span>
                            <span className="text-[11px] text-white/50">
                              on <span className="font-semibold text-white/80">{itemTitle}</span>
                            </span>
                            {comment.time > 0 && (
                              <span className="text-[10px] text-white/40">
                                · {new Date(comment.time).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-white/90">{comment.text}</p>
                          <div className="mt-1 text-[10px] font-semibold text-emerald-300/80">
                            👍 {comment.likesCount || 0} Likes
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAdminDeleteComment(itemId, comment.id, idx)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{isBusy ? 'Deleting...' : 'Delete'}</span>
                        </button>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SETTINGS (SOCIAL LINKS, ADMIN CREDENTIALS, 5 R2 LINKS, POSTER SETTINGS, MOVIES, LIVE TV) */}
      {activeTab === 'settings' && (
        <div className="space-y-4">
          {/* 0. SOCIAL PLATFORM LINKS (WHATSAPP ABOVE YOUTUBE, FACEBOOK & TIKTOK) */}
          <div className="rounded-xl border-2 border-[#d4af37]/60 bg-gradient-to-br from-[#170f26] to-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-bold text-[#f0cf65]">
              Social Platform Links (WhatsApp, Facebook, TikTok &amp; YouTube)
            </h3>
            <p className="mb-3 text-xs text-[#d3cce0]">
              WhatsApp icons on the top bar open chat only and never approve payments. Saved
              YouTube, Facebook, and TikTok links appear right below.
            </p>
            <div className="space-y-3">
              {/* WHATSAPP NUMBERS (ABOVE YOUTUBE, FACEBOOK, TIKTOK) */}
              <div className="rounded-lg border border-[#25D366]/55 bg-[#071810] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#25D366]">
                    WhatsApp Support Numbers (wa.me · Chat Only)
                  </span>
                  <span className="rounded border border-emerald-500/40 bg-emerald-950/90 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    Active on Top Bar
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {WHATSAPP_NUMBERS.map((wa) => (
                    <div
                      key={wa.intlDigits}
                      className="rounded-lg border border-[#25D366]/35 bg-[#0b0912] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#25D366]">{wa.label}</span>
                        <span className="rounded border border-emerald-500/40 bg-emerald-950/90 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          Saved
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-black tabular-nums text-white">
                        {wa.displayPhone}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-[#b0aab8]">{wa.href}</span>
                        <a
                          href={wa.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 font-bold text-[#25D366] underline hover:text-white"
                        >
                          Test Chat
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    {
                      key: 'whatsapp',
                      field: 'whatsappUrl',
                      label: 'WhatsApp Channel / Group / Number',
                      val: setWhatsappUrl,
                      setter: setSetWhatsappUrl,
                      savedVal: state.settings.whatsappUrl,
                      placeholder: 'https://whatsapp.com/channel/... or 0776043203',
                    },
                    {
                      key: 'telegram',
                      field: 'telegramUrl',
                      label: 'Telegram Channel Link',
                      val: setTelegramUrl,
                      setter: setSetTelegramUrl,
                      savedVal: state.settings.telegramUrl,
                      placeholder: 'https://t.me/yourchannel or @yourchannel',
                    },
                    {
                      key: 'tiktok',
                      field: 'tiktokUrl',
                      label: 'TikTok Profile Link',
                      val: setTiktokUrl,
                      setter: setSetTiktokUrl,
                      savedVal: state.settings.tiktokUrl,
                      placeholder: 'https://tiktok.com/@yourhandle',
                    },
                    {
                      key: 'facebook',
                      field: 'facebookUrl',
                      label: 'Facebook Page Link',
                      val: setFacebookUrl,
                      setter: setSetFacebookUrl,
                      savedVal: state.settings.facebookUrl,
                      placeholder: 'https://facebook.com/yourpage',
                    },
                    {
                      key: 'youtube',
                      field: 'youtubeUrl',
                      label: 'YouTube Channel Link',
                      val: setYoutubeUrl,
                      setter: setSetYoutubeUrl,
                      savedVal: state.settings.youtubeUrl,
                      placeholder: 'https://youtube.com/@yourchannel',
                    },
                  ] as const
                ).map((item) => {
                  const resolvedSaved = normalizeSocialUrl(item.savedVal, item.key);
                  const platformName = item.label.split(' ')[0];
                  return (
                    <div
                      key={item.key}
                      className="rounded-lg border border-[#6a0dad]/50 bg-[#0b0912] p-3"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="text-xs font-bold text-[#f0cf65]">{item.label}</label>
                        {resolvedSaved ? (
                          <span className="rounded bg-emerald-950/90 px-2 py-0.5 text-[10px] font-bold text-emerald-300 border border-emerald-500/40">
                            Saved
                          </span>
                        ) : (
                          <span className="rounded bg-amber-950/80 px-2 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-500/40">
                            Not set
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={item.val}
                          onChange={(e) => item.setter(e.target.value)}
                          placeholder={item.placeholder}
                          className={inputCls}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            saveSingleSocialPlatform(item.field, platformName, item.val)
                          }
                          className="min-h-[42px] shrink-0 rounded-lg bg-[#d4af37] px-3.5 text-xs font-bold text-black"
                        >
                          Save
                        </button>
                      </div>
                      {resolvedSaved && (
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate text-[#b0aab8]">{resolvedSaved}</span>
                          <a
                            href={resolvedSaved}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 font-bold text-[#f0cf65] underline hover:text-white"
                          >
                            Test Link
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div>
                <label className={labelCls}>Extra Social Links (Optional, comma separated)</label>
                <input
                  type="text"
                  value={setSocialLinks}
                  onChange={(e) => setSetSocialLinks(e.target.value)}
                  placeholder="https://instagram.com/..., https://..."
                  className={inputCls}
                />
              </div>
              <button
                type="button"
                onClick={saveSocialPlatforms}
                className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-bold text-black"
              >
                Save All Social Links
              </button>
            </div>
          </div>

          {/* 0B. PAYMENT PLANS MANAGER (NAME, PRICE, DAYS) */}
          <div className="rounded-xl border-2 border-[#d4af37]/50 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-bold text-[#f0cf65]">
              {editPlanId
                ? `Edit Payment Plan: ${planNameInput}`
                : 'Payment Plans (Name, Price & Days)'}
            </h3>
            <p className="mb-3 text-xs text-[#b0aab8]">
              Add, edit, or delete subscription payment plans by Name, Price (UGX), and Days. All
              saved plans appear directly for subscribers.
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Plan Name</label>
                <input
                  type="text"
                  value={planNameInput}
                  onChange={(e) => setPlanNameInput(e.target.value)}
                  placeholder="e.g. Daily, Weekly, Monthly"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Price (UGX)</label>
                <input
                  type="number"
                  value={planPriceInput}
                  onChange={(e) => setPlanPriceInput(e.target.value)}
                  placeholder="e.g. 5000"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Days</label>
                <input
                  type="number"
                  value={planDaysInput}
                  onChange={(e) => setPlanDaysInput(e.target.value)}
                  placeholder="e.g. 7"
                  className={inputCls}
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={savePaymentPlanRecord}
                className="min-h-[42px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-bold text-black"
              >
                {editPlanId ? 'Update Payment Plan' : '+ Add & Save Payment Plan'}
              </button>
              {editPlanId && (
                <button
                  type="button"
                  onClick={resetPaymentPlanForm}
                  className="min-h-[42px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="mt-3 space-y-2">
              {configuredPaymentPlans.map((planItem) => (
                <div
                  key={planItem.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white">{planItem.name}</div>
                    <div className="text-xs text-[#f0cf65] tabular-nums">
                      UGX {Number(planItem.price).toLocaleString()} · {planItem.days}{' '}
                      {planItem.days === 1 ? 'Day' : 'Days'}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditPlanId(planItem.id);
                        setPlanNameInput(planItem.name);
                        setPlanPriceInput(String(planItem.price));
                        setPlanDaysInput(String(planItem.days));
                      }}
                      className="min-h-[38px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1 text-xs font-bold text-[#f0cf65]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePaymentPlanRecord(planItem.id)}
                      className="min-h-[38px] rounded-md bg-[#b71c1c] px-3 py-1 text-xs font-bold text-white"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 1. ADMIN SIGN-IN CREDENTIALS (LOCKED TO ONE EMAIL, AT-WILL PASSWORD CHANGE) */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
              Admin Sign-In Security (Locked Email)
            </h3>
            <p className="mb-3 text-xs text-[#b0aab8]">
              Admin access on <span className="font-bold text-[#f0cf65]">/admin</span> supports{' '}
              <span className="font-bold text-white">admin</span> or{' '}
              <span className="font-bold text-white">{LOCKED_ADMIN_EMAIL}</span>. Only signed-in Admin can change the password at will.
            </p>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Locked Admin Email</label>
                <input
                  type="email"
                  value={LOCKED_ADMIN_EMAIL}
                  readOnly
                  disabled
                  className={`${inputCls} cursor-not-allowed opacity-75`}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>New Admin Password</label>
                  <input
                    type="password"
                    value={cpNew}
                    onChange={(e) => setCpNew(e.target.value)}
                    placeholder="Enter new password"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Confirm New Password</label>
                  <input
                    type="password"
                    value={cpConfirm}
                    onChange={(e) => setCpConfirm(e.target.value)}
                    placeholder="Confirm new password"
                    className={inputCls}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveAdminCredentials}
                className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
              >
                Update Admin Password
              </button>
            </div>
          </div>

          {/* 2. CLOUDFLARE R2 SETTINGS (5 CLEAR NUMBERED FIELDS FOR DIRECT 5MB CHUNKED UPLOAD) */}
          <div className="rounded-xl border-2 border-[#d4af37]/60 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
              R2 SETTINGS (Direct Fast Upload — No Stuck at 5%)
            </h3>
            <p className="mb-3 text-xs text-[#d3cce0]">
              Enter each Cloudflare R2 value into its exact box below. Large movies (e.g. 161MB+) upload directly from your phone/PC to Cloudflare R2 in 5MB chunks without passing through Vercel.
            </p>
            <div className="space-y-3">
              {(
                [
                  {
                    id: 'r2-account',
                    title: '1. Account ID',
                    value: r2AccountId,
                    setter: setR2AccountId,
                    placeholder: 'e.g. e6a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5',
                    help: 'Where to find: Cloudflare Dashboard > R2 > Overview',
                    valid: /^[a-f0-9]{32}$/i.test(r2AccountId.trim()),
                    type: 'text' as const,
                  },
                  {
                    id: 'r2-access',
                    title: '2. Access Key ID',
                    value: r2AccessKeyId,
                    setter: setR2AccessKeyId,
                    placeholder: 'e.g. a1b2c3d4e5f678901234567890abcdef',
                    help: 'Where to find: Cloudflare Dashboard > R2 > R2 API Tokens',
                    valid: r2AccessKeyId.trim().length >= 16,
                    type: 'text' as const,
                  },
                  {
                    id: 'r2-secret',
                    title: '3. Secret Access Key',
                    value: r2SecretKey,
                    setter: setR2SecretKey,
                    placeholder: r2HasSecretKey
                      ? `Saved on server (${SECRET_MASK}) — paste new key to replace`
                      : 'Paste 64-character Secret Access Key from R2 API Tokens',
                    help: 'Hidden (**** only) for security. Paste a new key only when rotating R2 credentials.',
                    valid:
                      r2SecretKey.trim().length >= 24 ||
                      (r2HasSecretKey && (!r2SecretKey.trim() || r2SecretKey.trim() === SECRET_MASK)),
                    type: 'password' as const,
                    isSecret: true,
                  },
                  {
                    id: 'r2-bucket',
                    title: '4. Bucket Name',
                    value: r2BucketName,
                    setter: setR2BucketName,
                    placeholder: 'vjemma-movies',
                    help: 'Where to find: Cloudflare Dashboard > R2 > Buckets',
                    valid: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(r2BucketName.trim()),
                    type: 'text' as const,
                  },
                  {
                    id: 'r2-public',
                    title: '5. Public URL',
                    value: r2PublicUrl,
                    setter: setR2PublicUrl,
                    placeholder: 'https://pub-xxxxxxxxxxxx.r2.dev',
                    help: 'Where to find: Cloudflare Dashboard > R2 > Buckets > Settings > Public Development URL',
                    valid: /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(r2PublicUrl.trim()),
                    type: 'url' as const,
                  },
                ] as {
                  id: string;
                  title: string;
                  value: string;
                  setter: (v: string) => void;
                  placeholder: string;
                  help: string;
                  valid: boolean;
                  type: 'text' | 'password' | 'url';
                  isSecret?: boolean;
                }[]
              ).map((field) => {
                const showBad = field.value.trim().length > 0 && !field.valid;
                return (
                  <div
                    key={field.id}
                    className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-sm font-black text-[#f0cf65]">{field.title}</span>
                      {field.valid ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>OK</span>
                        </span>
                      ) : showBad ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-400">
                          <AlertCircle className="h-4 w-4" />
                          <span>Check format</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300/80">
                          <AlertCircle className="h-4 w-4" />
                          <span>Required</span>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type={field.isSecret ? 'password' : field.type}
                        value={field.isSecret && r2HasSecretKey && field.value === r2SecretMasked ? SECRET_MASK : field.value}
                        onChange={(e) => {
                          field.setter(e.target.value);
                          setR2StatusOk(null);
                        }}
                        placeholder={field.placeholder}
                        className={`${inputCls} min-w-[200px] flex-1 ${
                          field.valid
                            ? 'border-emerald-500/60'
                            : showBad
                              ? 'border-rose-500/70'
                              : ''
                        }`}
                      />
                      {!field.isSecret && (
                        <button
                          type="button"
                          onClick={() => copyAdminText(field.id, field.value, field.title)}
                          className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-lg border border-[#d4af37]/60 bg-[#1a1328] px-3 text-xs font-bold text-[#f0cf65]"
                        >
                          {copiedKeyId === field.id ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedKeyId === field.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-[#b8b0cc]">{field.help}</p>
                  </div>
                );
              })}

              {r2StatusMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold ${
                    r2StatusOk === true
                      ? 'border-emerald-500/60 bg-emerald-950/50 text-emerald-200'
                      : r2StatusOk === false
                        ? 'border-rose-500/60 bg-rose-950/50 text-rose-200'
                        : 'border-[#d4af37]/50 bg-[#181226] text-[#f0cf65]'
                  }`}
                >
                  {r2StatusOk === true ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : r2StatusOk === false ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  )}
                  <span>{r2StatusMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={r2Testing || r2Saving}
                  onClick={handleTestR2Credentials}
                  className="min-h-[44px] rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2 text-xs font-extrabold text-white disabled:opacity-60"
                >
                  {r2Testing ? 'Testing Connection...' : 'Test Connection'}
                </button>
                <button
                  type="button"
                  disabled={r2Saving || r2Testing}
                  onClick={handleSaveR2Credentials}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2 text-xs font-black text-black disabled:opacity-60"
                >
                  {r2Saving ? 'Saving...' : 'Save R2 Settings'}
                </button>
              </div>
            </div>
          </div>

          {/* 2B. INTESAPAY SETTINGS (AUTO-APPROVE PAYMENTS 24/7) */}
          <div className="rounded-xl border-2 border-[#d4af37]/60 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
              INTESAPAY SETTINGS (Auto-Approve Payments · MTN / Airtel)
            </h3>
            <p className="mb-3 text-xs text-[#d3cce0]">
              Sends instant MTN MoMo / Airtel Money prompts through IntesaPay (intesapay.io) and unlocks accounts automatically on webhook confirmation. Your API Key and Signing Secret stay encrypted on the server.
            </p>
            <div className="space-y-3">
              {/* 1. API Key (secret — masked) */}
              <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-[#f0cf65]">1. IntesaPay API Key</span>
                  {ipApiKey.trim().length >= 8 ||
                  (ipHasApiKey && (!ipApiKey.trim() || ipApiKey.trim() === SECRET_MASK)) ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{ipHasApiKey ? 'Saved on server' : 'Entered'}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300/80">
                      <AlertCircle className="h-4 w-4" />
                      <span>Required</span>
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={ipApiKey === ipApiKeyMasked && ipHasApiKey ? SECRET_MASK : ipApiKey}
                  onChange={(e) => {
                    setIpApiKey(e.target.value);
                    setIpStatusOk(null);
                  }}
                  placeholder={
                    ipHasApiKey
                      ? `Saved on server (${SECRET_MASK}) — paste new intesapay_... key to replace`
                      : 'Paste your IntesaPay API Key (intesapay_...)'
                  }
                  className={inputCls}
                />
                <p className="mt-1.5 text-[11px] text-[#b8b0cc]">
                  Hidden (**** only). Sent as X-API-Key strictly from the server and never exposed to browsers.
                </p>
              </div>

              {/* 2. Merchant / Account ID */}
              <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-[#f0cf65]">2. Merchant / Account ID (externalMerchantId)</span>
                  {ipMerchantId.trim().length >= 3 ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Entered</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-white/60">
                      <span>Recommended</span>
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={ipMerchantId}
                    onChange={(e) => {
                      setIpMerchantId(e.target.value);
                      setIpStatusOk(null);
                    }}
                    placeholder="e.g. acct_... or shop-001"
                    className={`${inputCls} min-w-[200px] flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => copyAdminText('ip-mid', ipMerchantId, 'IntesaPay Merchant ID')}
                    className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-lg border border-[#d4af37]/60 bg-[#1a1328] px-3 text-xs font-bold text-[#f0cf65]"
                  >
                    {copiedKeyId === 'ip-mid' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedKeyId === 'ip-mid' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[#b8b0cc]">
                  Found on your IntesaPay account page (starts with acct_... or your external shop ID).
                </p>
              </div>

              {/* 3. Webhook Signing Secret */}
              <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-[#f0cf65]">3. Webhook Signing Secret (whsec_...)</span>
                  {ipSigningKey.trim().length >= 6 ||
                  (ipHasSigningKey && (!ipSigningKey.trim() || ipSigningKey.trim() === SECRET_MASK)) ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{ipHasSigningKey ? 'Saved on server' : 'Entered'}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-white/60">
                      <span>Optional</span>
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={ipSigningKey === ipSigningKeyMasked && ipHasSigningKey ? SECRET_MASK : ipSigningKey}
                  onChange={(e) => {
                    setIpSigningKey(e.target.value);
                    setIpStatusOk(null);
                  }}
                  placeholder={
                    ipHasSigningKey
                      ? `Saved on server (${SECRET_MASK}) — paste new whsec_... secret to replace`
                      : 'Paste Webhook Signing Secret (whsec_...) from IntesaPay console'
                  }
                  className={inputCls}
                />
                <p className="mt-1.5 text-[11px] text-[#b8b0cc]">
                  Verifies incoming IntesaPay webhooks before unlocking any account.
                </p>
              </div>

              {/* 4. Webhook URL & 5. API Base URL */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-[#f0cf65]">4. Webhook URL</span>
                    <span className="text-[11px] font-bold text-emerald-400">vjemma.site</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={ipCallbackUrl}
                      onChange={(e) => setIpCallbackUrl(e.target.value)}
                      placeholder="https://vjemma.site/api/intesapay/callback"
                      className={`${inputCls} min-w-0 flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => copyAdminText('ip-cb', ipCallbackUrl, 'IntesaPay Webhook URL')}
                      className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-lg border border-[#d4af37]/60 bg-[#1a1328] px-2.5 text-xs font-bold text-[#f0cf65]"
                    >
                      {copiedKeyId === 'ip-cb' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-[#f0cf65]">5. API Base URL</span>
                    <span className="text-[11px] font-bold text-emerald-400">HTTPS</span>
                  </div>
                  <input
                    type="text"
                    value={ipBaseUrl}
                    onChange={(e) => {
                      setIpBaseUrl(e.target.value);
                      setIpStatusOk(null);
                    }}
                    placeholder="https://api-test.intesapay.io"
                    className={inputCls}
                  />
                </div>
              </div>

              {/* 6. Mode Toggle (Test / Live) */}
              <div className="rounded-lg border border-[#6a0dad]/55 bg-[#0a0812] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-[#f0cf65]">6. Mode</span>
                  <span
                    className={`text-xs font-bold ${
                      ipMode === 'live' ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {ipMode === 'live' ? 'Live (Needs KYC ACTIVE)' : 'Test Mode (Sandbox)'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIpMode('test');
                      if (
                        !ipBaseUrl.trim() ||
                        ipBaseUrl.includes('api.intesapay.io')
                      ) {
                        setIpBaseUrl('https://api-test.intesapay.io');
                      }
                      setIpStatusOk(null);
                    }}
                    className={`min-h-[42px] rounded-lg border text-xs font-black uppercase tracking-wide transition-all ${
                      ipMode === 'test'
                        ? 'border-amber-400 bg-amber-500 text-black'
                        : 'border-white/15 bg-[#121619] text-white/75 hover:border-white/30'
                    }`}
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIpMode('live');
                      if (
                        !ipBaseUrl.trim() ||
                        ipBaseUrl.includes('api-test.intesapay.io')
                      ) {
                        setIpBaseUrl('https://api.intesapay.io');
                      }
                      setIpStatusOk(null);
                    }}
                    className={`min-h-[42px] rounded-lg border text-xs font-black uppercase tracking-wide transition-all ${
                      ipMode === 'live'
                        ? 'border-emerald-400 bg-emerald-500 text-black'
                        : 'border-white/15 bg-[#121619] text-white/75 hover:border-white/30'
                    }`}
                  >
                    Live
                  </button>
                </div>
              </div>

              {ipStatusMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-black ${
                    ipStatusOk === true
                      ? 'border-emerald-400 bg-emerald-950/75 text-emerald-200'
                      : ipStatusOk === false
                        ? 'border-rose-500 bg-rose-950/75 text-rose-200'
                        : 'border-[#d4af37]/50 bg-[#181226] text-[#f0cf65]'
                  }`}
                >
                  {ipStatusOk === true ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : ipStatusOk === false ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  )}
                  <span>{ipStatusMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={ipTesting || ipSaving}
                  onClick={handleTestInstaPayCredentials}
                  className="min-h-[44px] rounded-lg border border-[#d4af37] bg-gradient-to-br from-[#6a0dad] to-[#4b077e] px-4 py-2 text-xs font-extrabold text-white disabled:opacity-60"
                >
                  {ipTesting ? 'Testing IntesaPay...' : 'Test IntesaPay Connection'}
                </button>
                <button
                  type="button"
                  disabled={ipSaving || ipTesting}
                  onClick={handleSaveInstaPayCredentials}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2 text-xs font-black text-black disabled:opacity-60"
                >
                  {ipSaving ? 'Saving...' : 'Save IntesaPay Settings'}
                </button>
              </div>
            </div>
          </div>

          {/* 2C. GOSENTEPAY SETTINGS (MTN / AIRTEL STK PUSH AUTO-APPROVAL) */}
          <div className="rounded-xl border-2 border-emerald-500/60 bg-[#0d1413] p-4">
            <h3 className="mb-1 font-display text-base font-extrabold text-emerald-300">
              GOSENTEPAY SETTINGS (Direct MoMo STK Push · Auto-Approve VVIP)
            </h3>
            <p className="mb-3 text-xs text-[#d3cce0]">
              Sends instant STK Push directly to fans&apos; phones (UGX, min 500) and automatically unlocks VVIP for 30 days on callback. Secret Key stays strictly on server.
            </p>
            <div className="space-y-3">
              {/* 1. API Key */}
              <div className="rounded-lg border border-emerald-500/40 bg-[#070b0b] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-emerald-300">1. API Key</span>
                  {gsApiKey.trim().length >= 6 ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Entered</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300/80">
                      <AlertCircle className="h-4 w-4" />
                      <span>Required</span>
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={gsApiKey}
                    onChange={(e) => {
                      setGsApiKey(e.target.value);
                      setGsStatusOk(null);
                    }}
                    placeholder="Paste your GosentePay API Key"
                    className={`${inputCls} min-w-[200px] flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => copyAdminText('gs-api', gsApiKey, 'GosentePay API Key')}
                    className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-lg border border-emerald-400/50 bg-[#0f1f1c] px-3 text-xs font-bold text-emerald-200"
                  >
                    {copiedKeyId === 'gs-api' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedKeyId === 'gs-api' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {/* 2. Secret Key */}
              <div className="rounded-lg border border-emerald-500/40 bg-[#070b0b] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-emerald-300">2. Secret Key</span>
                  {gsSecretKey.trim().length >= 6 ||
                  (gsHasSecret && (!gsSecretKey.trim() || gsSecretKey.trim() === SECRET_MASK)) ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{gsHasSecret ? 'Saved on server' : 'Entered'}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300/80">
                      <AlertCircle className="h-4 w-4" />
                      <span>Required</span>
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  value={gsSecretKey === gsSecretMasked && gsHasSecret ? SECRET_MASK : gsSecretKey}
                  onChange={(e) => {
                    setGsSecretKey(e.target.value);
                    setGsStatusOk(null);
                  }}
                  placeholder={
                    gsHasSecret
                      ? `Saved on server (${SECRET_MASK}) — paste new Secret Key to replace`
                      : 'Paste your GosentePay Secret Key (kept on server only)'
                  }
                  className={inputCls}
                />
                <p className="mt-1.5 text-[11px] text-[#b8b0cc]">
                  Hidden (**** only). Stored encrypted on the server and never sent to browsers.
                </p>
              </div>

              {/* 3. Callback URL & 4. Base URL */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-500/40 bg-[#070b0b] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-emerald-300">3. Callback URL</span>
                    <span className="text-[11px] font-bold text-emerald-400">vjemma.site</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={gsCallbackUrl}
                      onChange={(e) => setGsCallbackUrl(e.target.value)}
                      placeholder="https://vjemma.site/api/gosentepay/callback"
                      className={`${inputCls} min-w-0 flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => copyAdminText('gs-cb', gsCallbackUrl, 'GosentePay Callback URL')}
                      className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-lg border border-emerald-400/50 bg-[#0f1f1c] px-2.5 text-xs font-bold text-emerald-200"
                    >
                      {copiedKeyId === 'gs-cb' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-500/40 bg-[#070b0b] p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-black text-emerald-300">4. Base URL</span>
                    <span className="text-[11px] font-bold text-emerald-400">HTTPS</span>
                  </div>
                  <input
                    type="text"
                    value={gsBaseUrl}
                    onChange={(e) => setGsBaseUrl(e.target.value)}
                    placeholder="api.gosentepay.com"
                    className={inputCls}
                  />
                </div>
              </div>

              {/* 5. Mode Toggle (Test / Live) */}
              <div className="rounded-lg border border-emerald-500/40 bg-[#070b0b] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-emerald-300">5. Mode</span>
                  <span
                    className={`text-xs font-bold ${
                      gsMode === 'live' ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {gsMode === 'live' ? 'Live (Real MoMo)' : 'Test Mode'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGsMode('test');
                      setGsStatusOk(null);
                    }}
                    className={`min-h-[42px] rounded-lg border text-xs font-black uppercase tracking-wide transition-all ${
                      gsMode === 'test'
                        ? 'border-amber-400 bg-amber-500 text-black'
                        : 'border-white/15 bg-[#121619] text-white/75 hover:border-white/30'
                    }`}
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGsMode('live');
                      setGsStatusOk(null);
                    }}
                    className={`min-h-[42px] rounded-lg border text-xs font-black uppercase tracking-wide transition-all ${
                      gsMode === 'live'
                        ? 'border-emerald-400 bg-emerald-500 text-black'
                        : 'border-white/15 bg-[#121619] text-white/75 hover:border-white/30'
                    }`}
                  >
                    Live
                  </button>
                </div>
              </div>

              {gsStatusMsg && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-black ${
                    gsStatusOk === true
                      ? 'border-emerald-400 bg-emerald-950/75 text-emerald-200'
                      : gsStatusOk === false
                        ? 'border-rose-500 bg-rose-950/75 text-rose-200'
                        : 'border-amber-400/50 bg-[#141a18] text-amber-200'
                  }`}
                >
                  {gsStatusOk === true ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : gsStatusOk === false ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  )}
                  <span>{gsStatusMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={gsTesting || gsSaving}
                  onClick={handleTestGosentePayCredentials}
                  className="min-h-[44px] rounded-lg border border-emerald-400 bg-[#0e2d25] px-4 py-2 text-xs font-extrabold text-emerald-200 hover:bg-[#133b30] disabled:opacity-60"
                >
                  {gsTesting ? 'Testing Connection...' : 'Test Connection'}
                </button>
                <button
                  type="button"
                  disabled={gsSaving || gsTesting}
                  onClick={handleSaveGosentePayCredentials}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-emerald-500 to-teal-400 px-5 py-2 text-xs font-black text-black disabled:opacity-60"
                >
                  {gsSaving ? 'Saving...' : 'Save GosentePay Settings'}
                </button>
              </div>
            </div>
          </div>

          {/* 2D. SITE BRAND LOGO (AUTO-OPTIMIZED TO WEBP <= 80KB / 300PX ON R2) */}
          <div className="rounded-xl border border-[#d4af37]/40 bg-[#111018] p-4">
            <h3 className="mb-1 font-display text-sm font-extrabold text-[#d4af37]">
              Site Brand Logo (Auto WebP &lt;= 80KB on R2)
            </h3>
            <p className="mb-3 text-xs text-[#b8b0cc]">
              Uploads directly to Cloudflare R2 as a lightweight WebP (&lt;= 80KB, 300px wide) and preloads automatically on homepage.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <img
                src={state.settings.logoUrl || BRAND_LOGO_URL}
                alt="Current Site Logo"
                referrerPolicy="no-referrer"
                className="h-14 w-14 shrink-0 rounded-full border-2 border-[#d4af37] bg-[#050507] object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={logoUploading}
                    onClick={() => logoFileRef.current?.click()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#d4af37] bg-[#6a0dad] px-4 py-1.5 text-xs font-extrabold text-white disabled:opacity-60"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{logoUploading ? 'Uploading Logo...' : 'Upload New Logo'}</span>
                  </button>
                  <input
                    ref={logoFileRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleUploadSiteLogo(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </div>
                {logoUploadStatus && (
                  <p className="text-[11px] font-semibold text-[#f0cf65]">{logoUploadStatus}</p>
                )}
              </div>
            </div>
          </div>

          {/* 3. POSTER DISPLAY CONTROLS & QUICK MOVIE POSTER MANAGER IN SETTINGS */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-2 font-display text-base font-extrabold text-[#d4af37]">
              Poster Display & Movie Card Settings
            </h3>
            <p className="mb-3 text-xs text-[#b0aab8]">
              Control everything shown on every movie poster (Tags, Rating, Year, Actors,
              Description, Like/Share/Comment) and edit any movie directly below.
            </p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {(
                [
                  ['Poster Tag Badge', setShowPosterLabel, setSetShowPosterLabel],
                  ['Rating Badge (★)', setShowPosterRating, setSetShowPosterRating],
                  ['Like / Share / Comment', setShowPosterSocialBar, setSetShowPosterSocialBar],
                  ['Release Year', setShowPosterYear, setSetShowPosterYear],
                  ['Name of Actors', setShowPosterActors, setSetShowPosterActors],
                  ['Movie Description', setShowPosterDescription, setSetShowPosterDescription],
                ] as [string, boolean, React.Dispatch<React.SetStateAction<boolean>>][]
              ).map(([title, checked, setter]) => (
                <label
                  key={title}
                  className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-lg border border-[#6a0dad]/50 bg-[#0a090f] px-3 py-2 text-xs font-bold text-white"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setter(e.target.checked)}
                    className="h-4 w-4 accent-[#d4af37]"
                  />
                  <span>{title}</span>
                </label>
              ))}
            </div>
            <button
              type="button"
              onClick={savePosterSettings}
              className="mt-3 min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
            >
              Save Poster Display Settings
            </button>

            {/* PUT NEW POSTER & EDIT / DELETE / SAVE INSIDE SETTINGS */}
            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-sm font-extrabold text-[#f0cf65]">
                  {editMovieId ? `Editing Poster: ${movieTitle}` : 'Put New Poster / Edit Existing Poster'}
                </h4>
                <button
                  type="button"
                  onClick={resetMovieForm}
                  className="min-h-[36px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-1 text-xs font-bold text-white"
                >
                  + Put New Poster
                </button>
              </div>
              <p className="mb-2.5 text-[11px] text-[#b0aab8]">
                Every new poster saved automatically includes Like, Share, and Comment buttons on the poster.
              </p>
              <div className="space-y-2.5 rounded-lg border border-[#6a0dad]/40 bg-[#09080f] p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={movieTitle}
                    onChange={(e) => setMovieTitle(e.target.value)}
                    placeholder="Movie / Poster Title"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    value={movieYear}
                    onChange={(e) => setMovieYear(e.target.value)}
                    placeholder="Year (e.g. 2026)"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={movieDuration}
                    onChange={(e) => setMovieDuration(e.target.value)}
                    placeholder="Duration / Time (e.g. 1h 45m)"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#f0cf65]">
                    Genres ({availableMovieGenreChoices.length} Options · Searchable Multi-Select)
                  </label>
                  <SearchableMultiSelect
                    idPrefix="set-gen"
                    placeholder="Search 50 genres..."
                    options={availableMovieGenreChoices}
                    selected={selectedMovieGenres}
                    onToggle={toggleMovieGenre}
                    defaultOpen={false}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#f0cf65]">
                    Categories ({availableMovieCategoryChoices.length} Options · Searchable Multi-Select)
                  </label>
                  <SearchableMultiSelect
                    idPrefix="set-cat"
                    placeholder="Search categories..."
                    options={availableMovieCategoryChoices}
                    groups={CATEGORY_GROUPS}
                    selected={selectedMovieCategories}
                    onToggle={toggleMovieCategory}
                    defaultOpen={false}
                  />
                </div>
                <BadgeCheckboxGroup selected={movieBadges} onToggle={toggleMovieBadge} />
                <SectionPlacementGroup selected={movieSections} onToggle={toggleMovieSection} />
                <div>
                  <label className="mb-1 block text-[11px] font-bold text-[#f0cf65]">
                    Custom Poster Label (Optional) — e.g. VIP
                  </label>
                  <input
                    type="text"
                    value={movieLabel}
                    onChange={(e) => setMovieLabel(e.target.value)}
                    placeholder="Optional legacy label (use Badges checkboxes above)"
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={movieActors}
                    onChange={(e) => setMovieActors(e.target.value)}
                    placeholder="Actors Names"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={movieRating}
                    onChange={(e) => setMovieRating(e.target.value)}
                    placeholder="Rating (e.g. 4.9)"
                    className={inputCls}
                  />
                </div>
                <textarea
                  value={movieDescription}
                  onChange={(e) => setMovieDescription(e.target.value)}
                  placeholder="Movie Description"
                  className={`${inputCls} min-h-[60px] resize-y`}
                />
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => settingsPosterFileRef.current?.click()}
                        className="min-h-[38px] rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Direct Upload Poster Image
                      </button>
                      <input
                        ref={settingsPosterFileRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => handlePosterFileChange(e.target.files?.[0] || null)}
                        className="hidden"
                      />
                    </div>
                    <input
                      type="url"
                      value={moviePosterLink}
                      onChange={(e) => {
                        setMoviePosterLink(e.target.value);
                        setPosterRemoved(false);
                        setUploadedPosterRef('');
                        setSelectedPosterFile(null);
                        setMoviePosterPreview(e.target.value.trim());
                      }}
                      placeholder="Or Paste Poster Image Link (https://...)"
                      className={inputCls}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={uploadInProgress}
                        onClick={() => settingsVideoFileRef.current?.click()}
                        className="min-h-[40px] w-full rounded-lg border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-extrabold uppercase text-white disabled:opacity-60"
                      >
                        UPLOAD VIDEO FILE FROM PHONE / COMPUTER
                      </button>
                      <input
                        ref={settingsVideoFileRef}
                        type="file"
                        accept="video/*,audio/*,.mp4,.mkv,.avi,.mov,.webm,.mp3,.m4v,.flv,.wmv,.3gp,.ts,.ogg,.ogv,.mpeg,.mpg"
                        onChange={(e) => handleVideoFileChange(e.target.files?.[0] || null)}
                        className="hidden"
                      />
                    </div>
                    <p className="text-[11px] text-[#c7bfdc]">
                      Use if video is on your phone. Goes direct to R2.
                    </p>
                    <input
                      type="url"
                      value={movieVideoLink}
                      onChange={(e) => {
                        setMovieVideoLink(e.target.value);
                        setUploadedVideoRef('');
                        setSelectedVideoFile(null);
                      }}
                      placeholder="PASTE VIDEO LINK HERE (https://pub-...r2.dev/...)"
                      className={inputCls}
                    />
                  </div>
                </div>
                {moviePosterPreview && (
                  <div className="flex flex-wrap items-end gap-3 pt-1">
                    <div className="relative h-[136px] w-[92px] overflow-hidden rounded-lg border border-[#d4af37] bg-[#181228]">
                      <img
                        src={moviePosterPreview}
                        alt="Poster Preview"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <PosterCornerBadges
                        badges={getEffectivePosterBadges({
                          label: movieLabel,
                          badges: movieBadges,
                          category: movieCategory,
                          sections: movieSections,
                        })}
                        hasBottomRating
                      />
                      <div className="absolute inset-x-0 bottom-0 grid grid-cols-3 divide-x divide-white/15 border-t border-[#6a0dad] bg-[#0b0714]/90 py-1 text-center text-[8px] font-bold text-white">
                        <span>Like</span>
                        <span>Share</span>
                        <span>Comment</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={removeMoviePoster}
                      className="min-h-[38px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Delete Poster
                    </button>
                  </div>
                )}
                {(uploadInProgress || movieUploadPaused || uploadPct > 0 || uploadErrorText) && (
                  <div className="rounded-xl border border-[#d4af37]/50 bg-[#08070d] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-white">
                        {uploadInProgress
                          ? uploadTransferText || formatUploadProgressBanner(uploadPct)
                          : uploadStatus}
                      </span>
                      {uploadInProgress ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={pauseMovieUpload}
                            className="rounded bg-amber-600/90 px-2.5 py-0.5 text-[11px] font-bold text-black"
                          >
                            Pause
                          </button>
                          <button
                            type="button"
                            onClick={cancelMovieUpload}
                            className="rounded bg-red-900/80 px-2 py-0.5 text-[11px] font-bold text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : movieUploadPaused ? (
                        <button
                          type="button"
                          onClick={resumeMovieUpload}
                          className="rounded bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold text-black"
                        >
                          Resume ({uploadPct}%)
                        </button>
                      ) : (
                        <span className="font-semibold text-[#f0cf65]">{uploadPct}%</span>
                      )}
                    </div>
                    <div className="mt-2 h-3 w-full overflow-hidden rounded-lg border border-[#d4af37]/40 bg-[#1a1824]">
                      <div
                        className="h-full bg-gradient-to-r from-[#6a0dad] to-[#d4af37] transition-all duration-300"
                        style={{ width: `${uploadPct}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={uploadInProgress}
                    onClick={saveMovieRecord}
                    className="min-h-[42px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-black uppercase text-black disabled:opacity-60"
                  >
                    {uploadInProgress
                      ? `Uploading (${uploadPct}%)...`
                      : editMovieId
                        ? 'SAVE MOVIE CHANGES'
                        : 'SAVE MOVIE'}
                  </button>
                  {editMovieId && (
                    <button
                      type="button"
                      onClick={resetMovieForm}
                      className="min-h-[42px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {state.movies.map((m) => (
                  <div
                    key={`set-mov-${m.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <AdminThumb srcRef={m.poster} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{m.title}</div>
                        <div className="truncate text-xs text-[#b0aab8]">
                          {[m.year, m.label, m.actors].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => startEditMovie(m.id, true)}
                        className="min-h-[38px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1 text-xs font-bold text-[#d4af37]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMovie(m.id)}
                        className="min-h-[38px] rounded-md bg-[#b71c1c] px-3 py-1 text-xs font-bold text-white"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 5B. GENRES & CATEGORIES INSIDE SETTINGS */}
          <div className="rounded-xl border-2 border-[#d4af37]/50 bg-[#111018] p-4 space-y-3">
            <div>
              <h3 className="mb-1 font-display text-base font-extrabold text-[#d4af37]">
                Genres &amp; Categories Lists
              </h3>
              <p className="text-xs text-[#b0aab8]">
                Edit Genres or Categories anytime, separated by commas. Updates apply instantly for customers and movie upload.
              </p>
            </div>
            <div>
              <label className={labelCls}>Genres (Comma-Separated)</label>
              <textarea
                value={setGenreLine}
                onChange={(e) => setSetGenreLine(e.target.value)}
                placeholder={DEFAULT_GENRE_LINE}
                className={`${inputCls} min-h-[68px] resize-y`}
              />
            </div>
            <div>
              <label className={labelCls}>Categories (Comma-Separated)</label>
              <textarea
                value={setCategoryLine}
                onChange={(e) => setSetCategoryLine(e.target.value)}
                placeholder={DEFAULT_CATEGORY_LINE}
                className={`${inputCls} min-h-[58px] resize-y`}
              />
            </div>
            <button
              type="button"
              onClick={saveGenreLine}
              className="min-h-[42px] shrink-0 rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-5 py-2 text-xs font-extrabold text-black"
            >
              Save Genres &amp; Categories
            </button>
          </div>

          {/* 5C. GENERAL APP SETTINGS */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              General App Settings
            </h3>
            <div className="space-y-3">
              <div>
                <label className={labelCls}>App Name</label>
                <input
                  type="text"
                  value={setAppName}
                  onChange={(e) => setSetAppName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Production Services</label>
                <input
                  type="text"
                  value="Photography · Videography · Documentary · Secretary · Computer Training"
                  readOnly
                  className={inputCls}
                />
              </div>

              <button
                type="button"
                onClick={saveSettings}
                className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
              >
                Save All Settings
              </button>
            </div>
          </div>

          {/* 6. LIVE TV LINKS SPACE INSIDE SETTINGS */}
          <div className="rounded-xl border border-[#d4af37]/30 bg-[#111018] p-4">
            <h3 className="mb-3 font-display text-base font-extrabold text-[#d4af37]">
              {editTvId ? `Edit TV Link: ${tvName}` : 'Live TV Links (Add, Save & Edit)'}
            </h3>
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>TV Channel Name</label>
                  <input
                    type="text"
                    value={tvName}
                    onChange={(e) => setTvName(e.target.value)}
                    placeholder="e.g. VJ EMMA Live TV"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Category / Tag</label>
                  <input
                    type="text"
                    value={tvCategory}
                    onChange={(e) => setTvCategory(e.target.value)}
                    placeholder="e.g. Luo TV, Gospel, News"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>TV Stream Link (URL / M3U8 / YouTube Live / Embed)</label>
                <input
                  type="url"
                  value={tvStreamUrl}
                  onChange={(e) => setTvStreamUrl(e.target.value)}
                  placeholder="https://..."
                  className={inputCls}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveTvChannelRecord}
                  className="min-h-[44px] rounded-lg bg-gradient-to-br from-[#d4af37] to-[#b58d1e] px-4 py-2 text-xs font-extrabold text-black"
                >
                  Save TV Link
                </button>
                {editTvId && (
                  <button
                    type="button"
                    onClick={resetTvForm}
                    className="min-h-[44px] rounded-lg bg-[#b71c1c] px-4 py-2 text-xs font-bold text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              {state.liveTvChannels && state.liveTvChannels.length > 0 && (
                <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
                  {state.liveTvChannels.map((ch) => (
                    <div
                      key={`set-tv-${ch.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#d4af37]/25 bg-[#0a090f] p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-white">{ch.name}</div>
                        <div className="truncate text-xs text-[#b0aab8]">{ch.streamUrl}</div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => startEditTvChannel(ch.id)}
                          className="min-h-[40px] rounded-md border border-[#d4af37] bg-[#6a0dad] px-3 py-1.5 text-xs font-bold text-[#d4af37]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTvChannel(ch.id)}
                          className="min-h-[40px] rounded-md bg-[#b71c1c] px-3 py-1.5 text-xs font-bold text-white"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
