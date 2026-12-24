program sum;
var
    i: integer;
    total: integer;
begin
    total := 0;
    for i := 1 to 25 do
        total := total + i;
    end;
    writeln(total);
end.
