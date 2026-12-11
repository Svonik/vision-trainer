import { AnimatePresence } from 'framer-motion';
import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { Toaster, toast } from 'sonner';
import { Layout } from './components/Layout';
import { PageTransition } from './components/PageTransition';
import { SuspenseFallback } from './components/SuspenseFallback';
import { CalibrationGuard } from './guards/CalibrationGuard';
import { DisclaimerGuard } from './guards/DisclaimerGuard';
import { GameSettingsGuard } from './guards/GameSettingsGuard';
import { TrainingSettingsGuard } from './guards/TrainingSettingsGuard';
import { t } from './modules/i18n';
import {
    getCalibration,
    isDisclaimerAccepted,
    isStorageAvailable,
} from './modules/storage';

const OnboardingWizard = lazy(() =>
    import('./pages/OnboardingWizard').then((m) => ({
        default: m.OnboardingWizard,
    })),
);
const GameSelectPage = lazy(() =>
    import('./pages/GameSelectPage').then((m) => ({
        default: m.GameSelectPage,
    })),
);
const SettingsPage = lazy(() =>
    import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const GamePage = lazy(() =>
    import('./pages/GamePage').then((m) => ({ default: m.GamePage })),
);
const StatsPage = lazy(() =>
    import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })),
);
const ProgressPage = lazy(() =>
    import('./pages/ProgressPage').then((m) => ({ default: m.ProgressPage })),
);
const SettingsHub = lazy(() =>
    import('./pages/SettingsHub').then((m) => ({ default: m.SettingsHub })),
);
const ModeSelectPage = lazy(() =>
    import('./pages/ModeSelectPage').then((m) => ({
        default: m.ModeSelectPage,
    })),
);
const TrainingSettingsPage = lazy(() =>
    import('./pages/TrainingSettingsPage').then((m) => ({
        default: m.TrainingSettingsPage,
    })),
);
const TrainingPlayPage = lazy(() =>
    import('./pages/TrainingPlayPage').then((m) => ({
        default: m.TrainingPlayPage,
    })),
);
const TrainingSummaryPage = lazy(() =>
    import('./pages/TrainingSummaryPage').then((m) => ({
        default: m.TrainingSummaryPage,
    })),
);
const DichopticVideoPage = lazy(() =>
    import('./pages/DichopticVideoPage').then((m) => ({
        default: m.DichopticVideoPage,
    })),
);

function isOnboardingComplete() {
    return isDisclaimerAccepted() && getCalibration().suppression_passed;
}

function InnerRoutes() {
    const location = useLocation();

    return (
        <AnimatePresence mode="wait">
            <PageTransition key={location.key}>
                <Routes location={location}>
                    <Route
                        path="/"
                        element={
                            <Navigate
                                to={
                                    isOnboardingComplete()
                                        ? '/mode-select'
                                        : '/onboarding'
                                }
                                replace
                            />
                        }
                    />
                    <Route
                        path="/mode-select"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <ModeSelectPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/games"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <GameSelectPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/games/:gameId/settings"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <SettingsPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/games/:gameId/stats"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <StatsPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/training/settings"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <TrainingSettingsPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/training/summary"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <TrainingSummaryPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/progress"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <ProgressPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/settings"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <SettingsHub />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
            </PageTransition>
        </AnimatePresence>
    );
}

function App() {
    useEffect(() => {
        if (!isStorageAvailable()) {
            toast.warning(t('storage.unavailable'), { duration: Infinity });
        }
    }, []);

    return (
        <HashRouter>
            <Suspense fallback={<SuspenseFallback />}>
                <Routes>
                    <Route path="/onboarding" element={<OnboardingWizard />} />
                    <Route
                        path="/games/:gameId/play"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <GameSettingsGuard>
                                        <GamePage />
                                    </GameSettingsGuard>
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/training/play"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <TrainingSettingsGuard>
                                        <TrainingPlayPage />
                                    </TrainingSettingsGuard>
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/video"
                        element={
                            <DisclaimerGuard>
                                <CalibrationGuard>
                                    <DichopticVideoPage />
                                </CalibrationGuard>
                            </DisclaimerGuard>
                        }
                    />
                    <Route
                        path="/*"
                        element={
                            <Layout>
                                <InnerRoutes />
                            </Layout>
                        }
                    />
                </Routes>
            </Suspense>
            <Toaster
                position="top-center"
                toastOptions={{
                    style: {
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        color: 'var(--text)',
                    },
                }}
            />
        </HashRouter>
    );
}

export default App;
