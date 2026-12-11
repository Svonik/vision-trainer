import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { AgeGroupStep } from '../components/calibration/AgeGroupStep';
import { AmblyopiaTypeStep } from '../components/calibration/AmblyopiaTypeStep';
import { DeepSuppressionWarning } from '../components/calibration/DeepSuppressionWarning';
import { GlassesTypeStep } from '../components/calibration/GlassesTypeStep';
import { SuppressionTestStep } from '../components/calibration/SuppressionTestStep';
import { WeakEyeStep } from '../components/calibration/WeakEyeStep';
import { useCalibration } from '../hooks/useCalibration';
import type { GlassesType } from '../modules/glassesColors';
import {
    type AmblyopiaType,
    appendSuppressionHistory,
    getCalibration,
    getDefaultSettings,
    saveCalibration,
    saveDefaultSettings,
} from '../modules/storage';
import { DisclaimerPage } from './DisclaimerPage';

type WizardStep =
    | 'disclaimer'
    | 'glasses'
    | 'age_group'
    | 'amblyopia_type'
    | 'weak_eye'
    | 'contrast';

const STEP_ORDER: WizardStep[] = [
    'disclaimer',
    'glasses',
    'age_group',
    'amblyopia_type',
    'weak_eye',
    'contrast',
];

export function OnboardingWizard() {
    const navigate = useNavigate();
    const [step, setStep] = useState<WizardStep>('disclaimer');
    const [direction, setDirection] = useState(1);
    const reducedMotion = useReducedMotion();
    const [glassesType, setGlassesType] = useState<GlassesType>(
        () => getCalibration().glasses_type,
    );
    const [weakEye, setWeakEye] = useState<'left' | 'right'>(
        () => getCalibration().weak_eye,
    );
    const [deepSuppressionWarning, setDeepSuppressionWarning] = useState(false);
    const {
        save,
        setGlassesType: saveGlassesType,
        setAgeGroup: saveAgeGroup,
    } = useCalibration();
    const stepRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        stepRef.current?.focus();
    }, []);

    const handleDisclaimerComplete = () => {
        setDirection(1);
        setStep('glasses');
    };

    const handleGlassesSelect = (type: 'red-cyan' | 'cyan-red') => {
        setGlassesType(type);
        saveGlassesType(type);
        setDirection(1);
        setStep('age_group');
    };

    const handleAgeGroupSelect = (ageGroup: '4-7' | '8-12') => {
        saveAgeGroup(ageGroup);
        setDirection(1);
        setStep('amblyopia_type');
    };

    const handleAmblyopiaTypeSelect = (amblyopiaType: AmblyopiaType) => {
        save({
            amblyopia_type: amblyopiaType,
            strabismus_warning_acknowledged:
                amblyopiaType === 'strabismus' || amblyopiaType === 'mixed',
        });
        setDirection(1);
        setStep('weak_eye');
    };

    const handleWeakEyeSelect = (selectedWeakEye: 'left' | 'right') => {
        setWeakEye(selectedWeakEye);
        save({ weak_eye: selectedWeakEye });
        setDirection(1);
        setStep('contrast');
    };

    const handleContrastComplete = (balancePoint: number) => {
        const suppressionDepth = 100 - balancePoint;
        const deepSuppression = suppressionDepth > 80;
        const suppressionResult = {
            suppressionDepth,
            balancePoint,
            timestamp: new Date().toISOString(),
        };
        save({ suppression_passed: true });
        appendSuppressionHistory(suppressionResult);
        // Store full suppression result
        saveCalibration({
            ...getCalibration(),
            suppression_passed: true,
            deep_suppression: deepSuppression,
            suppression_result: suppressionResult,
        });
        // Clamp lives in storage.normalizeDefaultSettings / clampFellowEyeContrast
        const defaults = getDefaultSettings();
        saveDefaultSettings({
            ...defaults,
            fellowEyeContrast: balancePoint,
        });
        if (deepSuppression) {
            setDeepSuppressionWarning(true);
        } else {
            navigate('/mode-select');
        }
    };

    const handleWarningContinue = () => {
        navigate('/mode-select');
    };

    const currentStepIndex = STEP_ORDER.indexOf(step);

    return (
        <div
            ref={stepRef}
            tabIndex={-1}
            className="outline-none min-h-screen relative"
            style={{ background: 'var(--bg-gradient)' }}
        >
            <AnimatePresence mode="wait" custom={direction}>
                <motion.div
                    key={step}
                    custom={direction}
                    initial={
                        reducedMotion
                            ? false
                            : { opacity: 0, x: direction * 60 }
                    }
                    animate={{ opacity: 1, x: 0 }}
                    exit={
                        reducedMotion
                            ? undefined
                            : { opacity: 0, x: direction * -60 }
                    }
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    className="min-h-screen"
                >
                    {step === 'disclaimer' && (
                        <DisclaimerPage onComplete={handleDisclaimerComplete} />
                    )}
                    {step === 'glasses' && (
                        <GlassesTypeStep
                            glassesType={glassesType}
                            onSelect={handleGlassesSelect}
                        />
                    )}
                    {step === 'age_group' && (
                        <AgeGroupStep onSelect={handleAgeGroupSelect} />
                    )}
                    {step === 'amblyopia_type' && (
                        <AmblyopiaTypeStep
                            amblyopiaType={getCalibration().amblyopia_type}
                            onSelect={handleAmblyopiaTypeSelect}
                        />
                    )}
                    {step === 'weak_eye' && (
                        <WeakEyeStep onSelect={handleWeakEyeSelect} />
                    )}
                    {step === 'contrast' && !deepSuppressionWarning && (
                        <SuppressionTestStep
                            glassesType={glassesType}
                            weakEye={weakEye}
                            onComplete={handleContrastComplete}
                        />
                    )}
                    {step === 'contrast' && deepSuppressionWarning && (
                        <DeepSuppressionWarning
                            onContinue={handleWarningContinue}
                        />
                    )}
                </motion.div>
            </AnimatePresence>

            {/* Dot step indicators */}
            <div className="fixed bottom-6 left-0 right-0 flex justify-center gap-2 z-50">
                {STEP_ORDER.map((s, i) => (
                    <span
                        key={s}
                        data-dot={s}
                        className={`w-2 h-2 rounded-full transition-colors ${
                            i < currentStepIndex
                                ? 'bg-[var(--cta)] opacity-60'
                                : i === currentStepIndex
                                  ? 'bg-[var(--cta)] w-4'
                                  : 'bg-[var(--border)]'
                        }`}
                    />
                ))}
            </div>
        </div>
    );
}
