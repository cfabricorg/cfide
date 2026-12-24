PROGRAM odd
    IMPLICIT NONE
    INTEGER :: i, total
    total = 0
    DO i = 1, 8
        total = total + 2 * i - 1
    END DO
    PRINT *, total
END PROGRAM odd
