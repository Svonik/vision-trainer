import { useCallback, useRef, useState } from 'react';
import type { GlassesType } from '../modules/glassesColors';
import {
    type AmblyopiaType,
    type CalibrationData,
    getCalibration,
    saveCalibration,
} from '../modules/storage';

interface CalibrationOverrides {
    suppression_passed?: boolean;
    glasses_type?: GlassesType;
    weak_eye?: 'left' | 'right';
    amblyopia_type?: AmblyopiaType;
    strabismus_warning_acknowledged?: boolean;
}

export function useCalibration() {
    const [stored] = useState(() => getCalibration());
    const [attempts, setAttempts] = useState(0);
    const [passed, setPassed] = useState(stored.suppression_passed);
    const [glassesType, setGlassesType] = useState(
        stored.glasses_type || 'red-cyan',
    );
    const [ageGroup, setAgeGroup] = useState(stored.age_group || '8-12');

    // Use refs to avoid stale closure in save()
    const passedRef = useRef(passed);
    passedRef.current = passed;
    const glassesRef = useRef(glassesType);
    glassesRef.current = glassesType;
    const ageGroupRef = useRef(ageGroup);
    ageGroupRef.current = ageGroup;

    const addAttempt = useCallback(() => {
        setAttempts((prev) => prev + 1);
    }, []);

    const pass = useCallback(() => {
        setPassed(true);
    }, []);

    const save = useCallback((overrides: CalibrationOverrides = {}) => {
        if (overrides.suppression_passed !== undefined) {
            setPassed(overrides.suppression_passed);
            passedRef.current = overrides.suppression_passed;
        }
        const current = getCalibration();
        const data: CalibrationData = {
            ...current,
            suppression_passed: passedRef.current,
            last_calibrated: new Date().toISOString(),
            glasses_type: glassesRef.current,
            age_group: ageGroupRef.current as '4-7' | '8-12',
            ...overrides,
        };
        saveCalibration(data);
    }, []);

    return {
        attempts,
        addAttempt,
        passed,
        pass,
        glassesType,
        setGlassesType,
        ageGroup,
        setAgeGroup,
        save,
    };
}
